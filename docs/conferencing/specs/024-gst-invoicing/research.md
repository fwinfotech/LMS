# Phase 0 Research: GST-Compliant Invoicing (024)

Every design decision actually taken in the shipped feature is recorded here with its rationale and the alternative rejected. The input is feature 015's billing module (the issued `Invoice` with a single flat 18% tax line and a racy global number) plus the GST-compliance obligation. No `NEEDS CLARIFICATION` remains.

Conventions reused from the scaffold (so we do not rediscover them):

- The single invoice write seam is `InvoiceIssuer.issueInvoice(tx, params)` — called from three already-transactional callers (the `BillingTrialSweeper` convert + rollover paths, and the `webhooks.service` PAYMENT_SUCCEEDED path). Changing **what** that one method writes makes every issue GST-compliant.
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` spreads `BILLING_ACTIONS`, so new actions auto-register (no recorder edit). The `AuditRecorder.record(event, tx)` write joins the same transaction as the state change.
- Cross-feature seams are PORTS with a default mock adapter bound by a `Symbol` provider — the `MockRazorpayAdapter` (`payment-processor.port.ts`) precedent: deterministic, network-free, a later live swap with no interface change.
- Money is **integer minor units (paise)** everywhere; no floats persisted.
- Append-only financial records are protected by DB triggers reusing `audit_append_only()` (the `audit_event`/`consent_record`/`Invoice`/`erasure_execution` precedent).

---

## R1 — Extend the shipped 015 `BillingModule` in place; no new module

**Decision.** Add all GST-invoicing providers/controllers **inside** the existing `BillingModule` (`apps/api/src/billing`). No new NestJS module, no new dependency edge, no cycle — the module already imports Rbac/Auth/Audit and owns the `Invoice` surface. The one invoice write seam (`InvoiceIssuer.issueInvoice`) is mutated in place; its three callers (sweeper×2, webhook) are untouched (the signature is unchanged save an optional `correlationId` with a safe default).

**Rationale.** GST compliance is a property of how invoices are issued + adjusted, not a new bounded context. Reusing the seam means every existing issue path becomes compliant for free; reusing the module avoids a new import edge (and any cycle risk). The data already lives in `Invoice`/`InvoiceLineItem`.

**Alternative rejected.** A separate `GstInvoicingModule` importing `BillingModule` — rejected: it would add a dependency edge and force re-exporting the issuer, with no isolation benefit (the credit-note/IRN/profile surfaces are billing surfaces).

---

## R2 — A pure, non-request-scoped tax calculator (round-per-line, sum to invoice)

**Decision.** `InvoiceTaxCalculator` (`invoice-tax-calculator.ts`) is `@Injectable` but **holds no state and injects nothing** — a singleton safe to call from the sweeper/webhook outside any HTTP request. Given line amounts (minor units) + `isInterState` + the rate it computes the per-line split: intra-state → CGST = SGST = `round(amount * (rate/2) / 100)` each, IGST = 0; inter-state → IGST = `round(amount * rate / 100)`, CGST = SGST = 0. The invoice totals are the **SUM of the per-line tax** (round-then-sum) — the invoice total is **never** rounded independently.

**Rationale.** Round-per-line-then-sum is the TAX-TOTALS-RECONCILE invariant: rounding the invoice total independently would drift from the line sum and break `cgst + sgst == taxAmount` (SC-001/SC-002). Keeping the calculator pure (no DI, no scope) lets it run in the non-request paths and be unit-tested in isolation.

**Alternative rejected.** Computing the tax once on the invoice total (not per line) — rejected: it cannot guarantee the per-line components sum exactly to the invoice components (the line-level rounding remainders are lost).

---

## R3 — Financial year in Asia/Kolkata, not UTC

**Decision.** `toFinancialYear(date)` (exported from `invoice-tax-calculator.ts`) shifts the instant to IST (UTC+5:30, no DST) and reads the IST calendar year + month: Jan–Mar belong to the FY that began the previous April, so `2026-03-31 23:30 IST → FY2025-26` and `2026-04-01 00:30 IST → FY2026-27`. This replaces the feature-015 `new Date().getUTCFullYear()` number suffix.

**Rationale.** GST financial years run Apr 1 → Mar 31 in Indian local time. The UTC-year logic could place a late-March-IST issuance into the wrong year and break the gap-free per-FY series. The FY is the series partition (`InvoiceSequence` is keyed by it), so it must be computed in IST.

**Alternative rejected.** A timezone library / `Intl` formatter — rejected: India has a fixed UTC+5:30 offset with no DST, so a constant millisecond shift is exact, dependency-free, and trivially testable at the boundary.

---

## R4 — Gap-free numbering via a transactional `InvoiceSequence` counter (`FOR UPDATE` + P2002-idempotent create)

**Decision.** `GstInvoicingService.nextSeriesNumber(tx, org, series, FY)` advances an `InvoiceSequence` row keyed `(org, series, FY)` with a `SELECT … FOR UPDATE` inside the caller's transaction, so concurrent issues serialize on the row (no gap, no duplicate). The row is **created on first use**; a concurrent first-creator wins the `@@unique` (`P2002`), the loser retries the locked `SELECT` (which now finds + locks the committed row). The number is formatted `${series}/${FY}/${padded6}` → `INV/FY2026-27/000001`.

**Rationale.** GST requires a contiguous per-supplier series with no gaps/duplicates (SEQUENTIAL-NO-GAPS, SC-003). The racy global `count()+1` of feature 015 could skip or duplicate under concurrency. A row-locked counter is the standard gap-free primitive; the `@@unique` + P2002 retry makes first-use idempotent. The `invoiceNumber` uniqueness moved from a global `@unique` to `@@unique([organizationId, invoiceNumber])` so two orgs can hold the same number without colliding.

**Alternative rejected.** A Postgres `SEQUENCE` per series — rejected: native sequences are **not** gap-free (a rolled-back transaction burns the number), violating the gap-free requirement; an explicit row-locked counter advances only on commit.

---

## R5 — Credit notes against an immutable invoice (own gap-free CRN series, mirrored split)

**Decision.** `GstInvoicingService.issueCreditNote(tx, …)` issues a `CreditNote` against an existing immutable invoice: it mirrors the source invoice's `isInterState` + `taxRatePercent` through the same `InvoiceTaxCalculator.split`, draws its own gap-free number from the `CRN` series via `nextSeriesNumber`, snapshots the supplier/place-of-supply, and writes the credit note + its line items in the caller's transaction. The **source invoice is never mutated** — a correction is a NEW credit note. The request-scoped `CreditNotesService` first resolves the invoice through the tenant client (foreign/unknown ⇒ 404), then delegates the CRN write inside a raw `$transaction`.

**Rationale.** GST forbids editing an issued invoice; the sanctioned correction is a credit note. Mirroring the source split keeps the credited tax consistent. Resolving the invoice through the tenant client first is the tenant-isolation backstop (a foreign invoice is indistinguishable from nonexistent — 404).

**Alternative rejected.** Mutating the invoice (or storing a negative-amount invoice) — rejected: it would break INVOICE-IMMUTABLE (the byte-stable record) and the gap-free `INV` series; the credit note is a distinct document with its own series.

---

## R6 — E-invoicing/IRN as a `Symbol`-bound port with a deterministic mock adapter

**Decision.** `EInvoicePort` (`einvoice.port.ts`) declares `generateIrn(request): EInvoiceResult`; `EINVOICE_PORT = Symbol('EINVOICE_PORT')` is the injection token; `MockEInvoiceAdapter` is the deterministic, **network-free** binding (`{ provide: EINVOICE_PORT, useExisting: MockEInvoiceAdapter }` in `BillingModule`). The mock computes a 64-char IRN as `HMAC-SHA256(WEBHOOK_SIGNING_SECRET, canonical-invoice-fields)`, derives a 16-digit ack number + a deterministic ack date from the IRN, and a base64url signed-QR payload — **no wall-clock, no network, no vendor SDK**. The result is stamped onto a separate `InvoiceIrn` row (never the invoice).

**Rationale.** The exact `MockRazorpayAdapter` precedent: a port + a deterministic mock means no live IRP call in dev/tests, and live mode is a later operational swap with no interface change. Determinism (same invoice ⇒ same IRN, byte-identical) is what makes re-generation idempotent (SC-005). NO card data ever touches this path.

**Alternative rejected.** A live IRP/GSP SDK now — rejected by the standing no-live-adapter posture (matches Razorpay/email/storage mocks). A random/non-deterministic IRN — rejected: it would defeat idempotent re-generation and reproducibility in tests.

---

## R7 — Idempotency: one `InvoiceIrn` per invoice (`invoiceId @unique` + P2002-catch)

**Decision.** `EInvoiceService.generate` short-circuits if an `InvoiceIrn` for the invoice already exists (re-POST returns the same row, no second IRN). The first generation writes the row in a `$transaction` (with the audit event); a concurrent generate that loses the `invoiceId @unique` catches `P2002` and returns the committed row. The audit `invoice.einvoice_generated` is written **only on first generation**.

**Rationale.** IRN generation must be idempotent (re-POST one row, SC-005). The `@unique` + P2002-catch is the same idempotency primitive used elsewhere (`ProcessedWebhookEvent`, the sequence create). Auditing only the first generation keeps the trail truthful (a re-POST is a no-op, not a new event).

**Alternative rejected.** An upsert that re-stamps on every POST — rejected: the row is append-only (the trigger refuses UPDATE) and a re-stamp would be a spurious mutation + a duplicate audit event.

---

## R8 — Request-scope discipline (singletons take `tx` + explicit `organizationId`)

**Decision.** `InvoiceIssuer`, `GstInvoicingService`, `InvoiceTaxCalculator`, and `MockEInvoiceAdapter` are **singletons** — they must NOT inject the REQUEST-scoped `TenantPrismaService` (they run inside the sweeper/webhook outside any HTTP request). They take the caller's `tx` (a `Prisma.TransactionClient`) + an explicit `organizationId`. Only the request-scoped read/upsert services — `GstProfileService`, `CreditNotesService`, `EInvoiceService` — use `TenantPrismaService` for tenant-scoped reads, then delegate the write to the non-request-scoped service inside a raw `$transaction`.

**Rationale.** Article VII tenant isolation has two enforcement paths: the tenant client for human routes, and an explicit org filter on the caller's tx for machine/sweeper paths (the established billing precedent). Injecting a request-scoped service into a singleton would break DI in the non-request paths.

**Alternative rejected.** Making the issuer/calculator request-scoped — rejected: they are called from the sweeper/webhook where there is no request, and request-scoping a hot write path is wasteful.

---

## R9 — Default-deny authorization: reuse `billing:read` / `billing:manage` (no new permission)

**Decision.** All GST surfaces reuse the feature-015 billing permissions. **Reads** (`GET` GST profile, credit notes, IRN, invoices) are gated `billing:read` (Owner / Admin / Auditor). **Writes** (`PUT` GST profile, `POST` credit note, `POST` IRN) are gated `billing:manage` (**Owner-only**, mutating + privileged → the guard's MFA gate). Org-scoped routes use `@OrgScoped()`; a foreign org id resolves to **404 NOT_FOUND** (indistinguishable from nonexistent). There is **no mutate/delete route** for an issued credit note or IRN (append-only).

**Rationale.** GST is a billing concern; the existing finance permissions already model the right separation of duties (Owner manages money, Admin/Auditor read). Adding a permission would fragment the matrix. The Auditor-read-only invariant carries through for free (Auditor never holds `billing:manage`).

**Alternative rejected.** A new `gst:manage` permission — rejected: no new role distinction is needed; `billing:manage` is already the Owner-exclusive, MFA-gated, mutating slot.

---

## R10 — Tamper-evident audit for every change (in-tx, PII-free)

**Decision.** Four typed constructors in `invoice-events.ts` — `InvoiceEvents.issued` / `eInvoiceGenerated` / `creditNoteIssued` / `gstProfileSet` — produce `BILLING_ACTIONS` events (`invoice.issued`, `invoice.einvoice_generated`, `creditnote.issued`, `billing.gst_profile_set`). Each is recorded through the unchanged `AuditRecorder.record(event, tx)` **in the same transaction** as the financial write (a failed audit rolls back the write — no unaudited path). Server-driven issuance uses `actorType:'SYSTEM'`; Owner-driven credit note / profile set / IRN generation use `actorType:'ACCOUNT'`. Payloads carry **facts only** — numbers, state codes, minor totals — **never** a card number or a GSTIN in a redaction-forbidden field (the GSTIN is a business id, recorded as a fact when relevant).

**Rationale.** Article XIV: every trust-relevant state change goes to the 009 hash-chained log through the established recorder; the in-tx emit guarantees no-unaudited-path. The new actions auto-register because `KNOWN_ACTIONS` spreads `BILLING_ACTIONS`.

**Alternative rejected.** A best-effort post-commit audit — rejected: a crash between commit and audit would leave an unaudited financial action; the in-tx emit prevents it.

---

## R11 — No-GST-profile fallback (B2C) preserves the pre-024 behavior

**Decision.** When an org has **no** `BillingGstProfile`, the issuer falls back to the previous flat behavior: `isInterState = false`, `cgstMinor = sgstMinor = igstMinor = 0`, and the invoice carries a single rounded flat tax at `GST_RATE_PERCENT` (the pre-024 behavior). With a profile, the split is computed and the invoice tax IS the round-then-sum of the split. The IRN/credit-note paths read the snapshotted invoice values (falling back to the profile only where a snapshot is absent).

**Rationale.** Not every org is GST-registered; a B2C/unregistered org must still get an invoice. Keeping the flat fallback also keeps the three callers + the existing feature-015 billing tests green (additive, backfill-free).

**Alternative rejected.** Requiring a GST profile before any invoice can issue — rejected: it would break B2C issuance and the existing sweeper/webhook callers + tests.

---

## R12 — Encryption-at-rest / secrets posture

**Decision.** This feature stores **no secret material**. GSTINs are business ids (not personal PII, not card data). The IRN HMAC key reuses the existing `WEBHOOK_SIGNING_SECRET` env (already redacted) — it never appears in a row or an audit payload; only the resulting (non-secret) IRN/ack/QR are persisted. `EINVOICE_PROVIDER` (only `'mock'`) and `EINVOICE_ENABLED` (default `true`; the POST surface 422s `EINVOICE_DISABLED` when false) are added to `env.ts`.

**Rationale.** GST documents are business records; there is nothing to encrypt at rest. Reusing the existing signing-secret env avoids introducing a new key for the deterministic mock.

**Alternative rejected.** A new `EINVOICE_HMAC_KEY` env — rejected: unnecessary for a deterministic mock; the existing secret suffices and is already redacted/managed.
