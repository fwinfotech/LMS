# Implementation Plan: GST Tax & Compliant Invoicing

**Feature ID:** `038-gst-tax-invoicing`
**Inputs:** `speckit-prompts/038-gst-tax-invoicing/plan.md` · spec: `specs/038-gst-tax-invoicing/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). No UI is built in this slice — the buyer
  invoice/download view and the admin tax-config screens land in the web surface (030/036) over
  `@repo/api-client`.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`, class-validator
  + `ValidationPipe`; `@repo/shared-kernel` (`Clock`, `IdGenerator`, `AuditRecordPort`, typed errors
  `ForbiddenError`/`ConflictError`/`NotFoundError`); `@repo/jobs` (`appendToOutbox`, `runOnce`,
  `EventBusPort.register`, `OutboxRepository`); the 008 `PolicyService.canManageMembers` (admin authz); the
  029 `BillingService`/`BillingInvoice` (extended with a `BillingInvoicePaid`/`BillingPaymentRefunded`
  outbox emit); the 013 `ObjectStoragePort` (`LocalObjectStorage`, reused for PDF bytes); `@repo/i18n`
  `formatCurrency` (INR). The concrete HTML→PDF render toolchain is an open follow-up (see research D9).
- **Storage:** PostgreSQL — new Prisma models `SellerTaxProfile`, `ProductTaxRule`, `GstTaxInvoice`,
  `GstTaxInvoiceLine`, `GstCreditNote`, `InvoiceNumberSeries` (all `tenant_id`, tenant-aware indexes). Raw
  SQL is used only for the FY-bounded **gap-free counter** allocation
  (`UPDATE invoice_number_series SET next_value = next_value + 1 … RETURNING next_value`, or
  `SELECT … FOR UPDATE`) inside the finalization transaction. Outbox table reused from 003; audit via the
  025 append-only store through the `AUDIT_RECORD` port. 029's `billing_invoice` is unchanged.
- **Testing:** Vitest — unit (`computeGst` equal-halves + inclusive reversal + zero-tax bill-of-supply;
  `resolvePlaceOfSupply` priority + fail-closed; `indianFinancialYear`; `formatInvoiceNumber`), integration
  (`gst.integration.test.ts`: paid-event → tax invoice with split + number + audit; refund-event → credit
  note; document async pending→ready via the renderer; admin config upserts), invariants-gate
  (`gst.invariant.test.ts`: split-sum, no-reprice, fail-closed POS, **gap-free numbering under concurrent
  finalization**, one-invoice-per-settlement on re-delivery, issued-immutable, tenant isolation, admin-only
  config). Clock + IdGenerator injected for determinism. Contract coverage via the shared OpenAPI emit.
- **Target Platform:** `apps/api` (the `gst` module: config + reads + the outbox subscribers for
  finalization/credit-note) and `apps/worker` (the async PDF `GstDocumentRenderer` subscriber). No
  frontend in this slice.
- **Project Type:** SpecKit "Web application" structure; 4-app monorepo extension. This slice touches
  `apps/api`, `apps/worker`, `packages/database` (schema/migration), and adds a code-only emit to the 029
  billing module.
- **Performance Goals:** finalization (compute + number + persist + outbox) p95 < 300 ms; tax-invoice read
  p95 < 250 ms; document-status/download read p95 < 200 ms; the rendered document available within seconds
  of finalization (async, off the request path). Numbering allocation is a single row-locked update.
- **Constraints:** tenant isolation (IV) on every query; admin-only config + buyer-self GSTIN/download
  authz in the application layer (V) via `PolicyService`; domain-enforced invariants — split-sum,
  no-reprice, gap-free numbering, fail-closed place-of-supply, issued-immutable (II); exactly-once
  finalization via outbox + `runOnce` + `(tenantId, billingInvoiceId)` unique (VII/XIV); append-only audit
  on finalize/credit-note (II/IX); GSTIN validated at the boundary (XVIII); typed errors 403/409/422/404
  (X); `/v1` + pagination on list (X); INR locale formatting (XV); timestamps UTC. No net-new protected PII
  beyond the buyer GSTIN (a commercial registration identifier) — no extra consent gate, consistent with
  029.
- **Scale/Scope:** tens of thousands of finalized invoices per organization per financial year; finalization
  is event-driven (bursty at settlement spikes); document reads buyer-driven, low write. The counter row is
  the only contended write per `(tenant, docType, FY)`.

## Constitution Check

- [x] Gate 1 (pre-research): no blocking violations. Tax math + split-sum + inclusive-reversal +
  fail-closed POS + gap-free numbering invariants live in the domain (pure VOs `computeGst`,
  `resolvePlaceOfSupply`, `indianFinancialYear`), not controllers/DB-only (II/XII). The finalization use
  case is pure — no HTTP/SQL/Redis inside it beyond Prisma repos and the injected ports (III). Every query
  carries `tenantId` (IV). Admin config gated by `PolicyService`; buyer GSTIN/download self-scoped (V).
  Finalization/credit-note ride 029's outbox events with a single subscriber owner and `runOnce`
  effectively-once (VII/XIV) — the producing feature (029) is not called by GST and does not call GST.
  Prisma for CRUD/tx, raw SQL only for the row-locked counter (IX). GSTIN validated at the boundary
  (XVIII). Typed errors + `/v1` + pagination (X). INR formatting (XV). Append-only audit on finalize/issue
  (II/IX). Recorded deviations below.
- [x] Gate 2 (post-design): re-checked. The headline invariants are proven by `gst.invariant.test.ts` in
  `test:invariants:gate` (split-sum, no-reprice, fail-closed POS, gap-free numbering under concurrency,
  one-invoice-per-settlement, issued-immutable, tenant isolation, admin-only). Deviations from the
  prompt's fuller scope — the additive 029 outbox emit (since 029 ships none today), the minimal 029
  refund-emit, the pluggable (not-yet-concrete) PDF renderer, single-line invoices over 029's
  single-amount, no e-invoice/IRN, deferred OpenAPI/client regen — are recorded in Complexity Tracking as
  intentional scope decisions, not constitution violations.

## Design notes

- **data-model.md:** seven models — `SellerTaxProfile` (status/GSTIN/state/numbering, soft-delete),
  `ProductTaxRule` (`ratePpm` default 180000, `hsnSac` default `999293`, `priceMode` default inclusive,
  per `(tenant,course)`), `GstTaxInvoice` (immutable issued doc; also `bill_of_supply`; unique
  `(tenant,billingInvoiceId)` and `(tenant,number)`), `GstTaxInvoiceLine` (snapshotted classification +
  per-line split), `GstCreditNote` (reverses an invoice; own series), `InvoiceNumberSeries` (FY-bounded
  counter per `(tenant,docType,FY)`). VOs `computeGst`, `resolvePlaceOfSupply`, `indianFinancialYear`,
  `formatInvoiceNumber`. Invariants INV-1..INV-10. Events `BillingInvoicePaid`/`BillingPaymentRefunded`
  (consumed), `TaxInvoiceFinalized`/`CreditNoteIssued` (produced). One migration adds the tables.
- **contracts/:** REST under `/v1/gst` — `PUT/GET seller-profile`, `PUT/GET products/:courseId/tax-rule`
  (admin), `PUT invoices/:id/buyer-details` (buyer self), `GET invoices` (paginated), `GET invoices/:id`,
  `GET invoices/:id/document` + `GET credit-notes/:id/document` (async: 200 ready / 202 preparing, never an
  error while rendering). Typed errors 403/409/422/404. Internal: the two consumed + two produced outbox
  events, the reused `ObjectStoragePort`/`AuditRecordPort`/`PolicyService` ports, and `GST_DEFAULTS`.
  OpenAPI emit + `@repo/api-client` regen is a batched follow-up (as in 029).
- **application:** `GstConfigService` (`setSellerProfile`/`getSellerProfile`/`setProductTaxRule`/
  `getProductTaxRule`, admin-gated, upserts); `GstBuyerDetailsService.setBuyerDetails` (self-scoped, blocks
  after finalization); `GstFinalizationService.finalizeFromPaidInvoice` (resolve POS fail-closed → compute
  split → allocate number in-tx → persist invoice+line → audit → append `TaxInvoiceFinalized`);
  `GstCreditNoteService.issueFromRefund` (load original → reverse split → allocate `CRN` number → persist →
  audit → append `CreditNoteIssued`); `GstQueryService` (list/read/document-status). Number allocation via
  `InvoiceNumberAllocator` (the only raw-SQL touch). All use cases free of HTTP; controllers thin.
- **infrastructure:** Prisma repos for each aggregate; `InvoiceNumberAllocator` runs the row-locked counter
  update inside the caller's `$transaction`; finalization persists invoice+line+outbox in one
  `$transaction`; the consumed events are registered on the **003** `EventBusPort` with `runOnce` guards;
  the **029** settlement/refund emits add `appendToOutbox` calls into `BillingService` (code-only). The
  worker `GstDocumentRenderer` subscribes to `TaxInvoiceFinalized`/`CreditNoteIssued`, renders the PDF,
  stores via the 013 `ObjectStoragePort`, and updates `documentStatus`/`documentKey` (idempotent via
  `runOnce`).
- **presentation:** thin `GstController` (`@Controller({ path: 'gst', version: '1' })`, `JwtAuthGuard`, tag
  `gst`); DTOs (`SetSellerProfileDto` with GSTIN regex, `SetProductTaxRuleDto`, `SetBuyerDetailsDto`)
  validated by class-validator; admin guard via `PolicyService` in the service layer; document routes return
  the pending/ready view, never an error while preparing.
- **frontend:** none in this slice — admin GST settings + buyer invoice list/download consume
  `@repo/api-client` in 030/036 (design system, i18n INR, a11y) when those surfaces are built.
- **observability:** spans on finalize/credit-note/render; structured logs carry
  `tenantId`/`billingInvoiceId`/`invoiceNumber`/`documentStatus` (never GSTIN-as-PII in error logs beyond
  the resource id); SLO signals — finalization latency, numbering-contention/retry counts, render
  job success/failure + DLQ, document-ready lag. Audit records on finalize/issue.
- **quickstart.md:** configure a registered seller profile + a product tax rule, settle a 029 invoice
  (emits `BillingInvoicePaid`) → a tax invoice with the CGST/SGST or IGST split, a gap-free number, and an
  audit record; re-deliver the event (no duplicate); refund → a credit note reversing the split; poll the
  document until ready; run the fail-closed (unknown POS) and tenant-isolation negative paths.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| This slice **adds** the `BillingInvoicePaid`/`BillingPaymentRefunded` outbox emit (and a minimal `BillingService.refund`) into 029, which today emits no outbox event and has no refund path | FR-014 requires finalization to be **event-triggered** and FR-013 requires a credit note on refund; 029 ships only an audit record on `pay` and no refund — the event/refund must exist for the GST consumer to fire | Calling the GST finalizer inline from `BillingService.pay` would violate Art. VII/XIV (producer calling a consumer directly, side-effect off the outbox); deferring credit notes would drop in-scope FR-013 |
| Concrete PDF render toolchain not chosen; renderer is a pluggable worker subscriber writing via the 013 `ObjectStoragePort` | The async-document **contract** (event + `documentStatus`/`documentKey` + object storage, the 020 pattern) is what proves FR-011/SC-006; the HTML→PDF library is an implementation detail not on the correctness path | Hard-wiring a specific renderer now would couple the slice to a toolchain choice without exercising a new safety property; 020 deferred the same |
| Single-line tax invoice (one `GstTaxInvoiceLine` per invoice) | 029's `BillingInvoice` carries one `amountCents`, so there is exactly one line to tax today; the line table is modeled for many so an itemized invoice needs no later migration | Building multi-line proration with no multi-line source data would be untested speculative surface |
| Rate stored as parts-per-million (`ratePpm`), tax in integer paise | Integer ppm + paise makes the equal-halves (`sgst = tax − cgst`) and inclusive-reversal (`tax = grandTotal − round(grandTotal/(1+rate))`) invariants exact and float-drift-free (SC-002/003) | A float percent in rupees reintroduces rounding drift on exactly the two amounts the success criteria measure to zero discrepancy |
| FY-bounded gap-free numbering via a row-locked counter + raw `UPDATE … RETURNING`, not a Postgres `SEQUENCE` | A `SEQUENCE` is not gap-free under rollback and cannot be partitioned per `(tenant, docType, FY)` with a reset; the row-locked counter is transactional with the insert so a blocked/rolled-back finalization consumes no number (FR-009, INV-3/4/5) | A `SEQUENCE` leaves gaps on rollback; `max(seq)+1` races under concurrent finalization — both fail SC-004 |
| Reverse-charge not modeled; no reserved flag at launch | The clarification explicitly defers reverse-charge to a later slice; every in-scope supply is forward-charge (FR-018) | An always-false `reverseCharge` flag is unused schema surface that the clarification told us not to add yet |
| No e-invoice/IRN/QR, no GSTR-1 returns endpoint, OpenAPI/`@repo/api-client` regen deferred | Out of the headline compute→number→document→credit-note scope; consistent with 029's deferral of its OpenAPI emit | Deferred follow-ups recorded in research; routes are covered by integration/invariant suites in the meantime |
| No extra consent gate (Art. VI) | The only new identifier captured is the buyer GSTIN — a commercial GST registration number, not protected personal data; consistent with 029 capturing no consent | Gating a flow that adds no protected personal-data class adds friction with no privacy benefit |
