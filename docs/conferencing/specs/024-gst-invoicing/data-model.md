# Phase 1 — Data Model: GST-Compliant Invoicing (024)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing model is altered destructively** — `Invoice` and `InvoiceLineItem` gain new nullable/defaulted columns (existing rows backfill-free), `Organization` gains back-relations only, and five new models are added. Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + an `Organization` relation (`onDelete: Cascade`), `@@index([organizationId, …])`, `createdAt`/`issuedAt`. **All money is integer minor units (paise)** — no floats, no fractional paise.

**Tenant scoping rule (Article VII):** every owned row carries `organizationId`. Human/Owner routes read/write through the request-scoped `TenantPrismaService`; the non-request-scoped issue path (`InvoiceIssuer` / `GstInvoicingService`, called from the sweeper/webhook outside an HTTP request) scopes by an **explicit** `organizationId` filter on the caller's `tx`. `CreditNoteLineItem` is keyed by `creditNoteId` only (no `organizationId`) — the `InvoiceLineItem` precedent (written with its parent in the issuing transaction).

**Append-only rule (Article XIV):** an issued financial record is byte-stable. `CreditNote`, `CreditNoteLineItem`, and `InvoiceIrn` are protected at the DB level by triggers in [`migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql) (lines 364–400) that reuse the shared `audit_append_only()` function to refuse `UPDATE`/`DELETE`. `Invoice` is already protected by the feature-015 `invoice_append_only()` trigger (refuses mutation once it leaves `DRAFT`). `InvoiceSequence` and `BillingGstProfile` are **intentionally mutable** (the counter advances; the profile is re-set) → **no trigger**.

---

## 1. Enum reuse (no new enum)

`Invoice.status` continues to use the feature-015 `InvoiceStatus` enum (`DRAFT | ISSUED | PAID | VOID`). The issuer writes invoices directly as `ISSUED`. `CreditNote.status` and `InvoiceIrn.status` are plain `String` columns, not Prisma enums:

- `InvoiceIrn.status` — `String @default("GENERATED")`; carries a `CANCELLED` value slot for a later 24h-window cancellation task (this feature only **generates**).
- There is no `CreditNote.status` column (a credit note is append-only once issued — there is no lifecycle to model).

---

## 2. `Invoice` (EXTENDED) — the immutable tax invoice (`@@map` default `Invoice`)

Feature 024 adds the GST split + supplier/place-of-supply snapshot + financial-year columns to the existing `Invoice`. All new columns are **nullable or defaulted** (existing rows reconcile unchanged) and are written in the **same INSERT** as the invoice (the append-only trigger refuses any follow-up UPDATE of a non-DRAFT invoice). The uniqueness of `invoiceNumber` **moved from a global `@unique` to a composite `@@unique([organizationId, invoiceNumber])`** so two orgs can each hold `INV/FY2026-27/000001` without colliding (GST requires a per-supplier series).

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `String @id @default(uuid())` | PK |
| `organizationId` | `String` | **tenant boundary** |
| `subscriptionId` | `String` | the billed subscription |
| `invoiceNumber` | `String` | gap-free per-supplier series, e.g. `INV/FY2026-27/000001` (was a global `INV-<year>-<count>`) |
| `status` | `InvoiceStatus @default(ISSUED)` | issuer writes `ISSUED` |
| `periodStart` / `periodEnd` | `DateTime` | billed period |
| `currency` | `String @default("INR")` | INR only (multi-currency is feature 040) |
| `subtotalMinor` | `Int` | pre-tax, pre-discount |
| `discountMinor` | `Int @default(0)` | feature 040 coupon discount (pre-tax) |
| `couponCode` | `String?` | feature 040 snapshot |
| `taxRatePercent` | `Int @default(18)` | the GST rate applied |
| `taxAmountMinor` | `Int @default(0)` | the total tax (= round-then-sum of the split) |
| `totalMinor` | `Int` | `subtotal − discount + tax` |
| `gstin` | `String?` | feature-015 column (supplier GSTIN; also set to `supplierGstin` at issue) |
| `placeOfSupply` | `String?` | feature-015 column (also set to the state code at issue) |
| **`placeOfSupplyStateCode`** | `String?` | **024** — 2-digit place-of-supply state code, **snapshot at issue** |
| **`supplierStateCode`** | `String?` | **024** — 2-digit supplier state code, snapshot at issue |
| **`supplierGstin`** | `String?` | **024** — supplier GSTIN snapshot (a business id, not personal PII) |
| **`isInterState`** | `Boolean @default(false)` | **024** — `supplierState != placeOfSupplyState` ⇒ IGST, else CGST+SGST |
| **`cgstMinor`** | `Int @default(0)` | **024** — central GST (intra-state), minor units |
| **`sgstMinor`** | `Int @default(0)` | **024** — state GST (intra-state), minor units |
| **`igstMinor`** | `Int @default(0)` | **024** — integrated GST (inter-state), minor units |
| **`financialYear`** | `String?` | **024** — `FY2026-27` (Apr 1–Mar 31, Asia/Kolkata) — the series partition |
| `issuedAt` | `DateTime @default(now())` | issue time |
| `createdAt` | `DateTime @default(now())` | |

Relations: `lineItems InvoiceLineItem[]`, **`creditNotes CreditNote[]`** (024), **`irn InvoiceIrn?`** (024 — at most one IRN per invoice).
Constraints: **`@@unique([organizationId, invoiceNumber])`** (024 — per-supplier gap-free series), `@@index([organizationId, issuedAt])`.

- **Role / invariants.** The immutable tax invoice. **INVOICE-IMMUTABLE** — once `ISSUED`, the feature-015 trigger refuses any raw UPDATE/DELETE; a correction is a NEW `CreditNote`, never an edit. **TAX-TOTALS-RECONCILE** — for an intra-state supply `cgstMinor + sgstMinor == taxAmountMinor` and `igstMinor == 0`; for inter-state `igstMinor == taxAmountMinor` and `cgstMinor == sgstMinor == 0`. The supplier/place-of-supply values are an **immutable snapshot** of the (mutable) `BillingGstProfile` at issue time.

## 3. `InvoiceLineItem` (EXTENDED) — one billed line

Feature 024 adds the **per-line** GST split (round-per-line, then the invoice totals are the SUM of the line tax). Additive/defaulted; written with the line in the issuing transaction.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `String @id @default(uuid())` | PK |
| `invoiceId` | `String` | parent (no `organizationId` — keyed by `invoiceId`) |
| `description` | `String` | plan / seat block / add-on |
| `quantity` | `Int @default(1)` | |
| `unitPriceMinor` | `Int` | minor units |
| `amountMinor` | `Int` | `quantity * unitPriceMinor` |
| **`taxRatePercent`** | `Int @default(0)` | **024** — the rate applied to this line (the real rate with a profile, 0 in the flat fallback) |
| **`cgstMinor`** | `Int @default(0)` | **024** — this line's central GST (rounded) |
| **`sgstMinor`** | `Int @default(0)` | **024** — this line's state GST (rounded) |
| **`igstMinor`** | `Int @default(0)` | **024** — this line's integrated GST (rounded) |

Constraints: `@@index([invoiceId])`. Relation: `invoice Invoice` (`onDelete: Cascade`).

- **Role / invariant.** Carries the **round-per-line** GST so the invoice totals are the round-then-sum of these lines (never the invoice total rounded independently — that would drift from the line sum). Underpins **TAX-TOTALS-RECONCILE** (SC-002).

## 4. `BillingGstProfile` (NEW, MUTABLE) — `@@map("billing_gst_profile")`

The per-org GST identity + place-of-supply config. **MUTABLE** — set/replaced by an idempotent `upsert` (the branding/rights-request precedent). Its values are **snapshotted onto each invoice at issue** (the profile is mutable; the invoice copy is immutable). `supplierGstin`/`customerGstin` are **business ids, not personal PII**; no card data ever lives here.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `String @id @default(uuid())` | PK |
| `organizationId` | `String @unique` | **tenant boundary** — one profile per org |
| `supplierLegalName` | `String` | registered supplier legal name |
| `supplierGstin` | `String` | 15-char GSTIN |
| `supplierStateCode` | `String` | 2-digit GST state code |
| `customerGstin` | `String?` | optional B2B customer GSTIN |
| `placeOfSupplyStateCode` | `String` | 2-digit place-of-supply code (defaults to supplier state for B2C) |
| `createdAt` | `DateTime @default(now())` | |
| `updatedAt` | `DateTime @updatedAt` | |

Relation: `organization Organization` (`onDelete: Cascade`). No `@@index` beyond the `@unique`.

- **Role / invariant.** The single source of supplier identity + place of supply per org. The `supplierStateCode` vs `placeOfSupplyStateCode` comparison **decides intra/inter-state at issue time** (`isInterState`). No DB trigger — it is intentionally re-settable.

## 5. `InvoiceSequence` (NEW, MUTABLE) — `@@map("invoice_sequence")`

The transactional **gap-free counter**. One row per `(organizationId, series, financialYear)`; `lastNumber` is advanced under `FOR UPDATE` inside the issuing transaction so numbering is contiguous with **no gaps, no duplicates**. `series ∈ {'INV','CRN'}`.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `String @id @default(uuid())` | PK |
| `organizationId` | `String` | **tenant boundary** |
| `series` | `String` | `'INV'` (invoices) \| `'CRN'` (credit notes) |
| `financialYear` | `String` | `FY2026-27` |
| `lastNumber` | `Int @default(0)` | the last number issued in this series |
| `createdAt` | `DateTime @default(now())` | |
| `updatedAt` | `DateTime @updatedAt` | |

Relation: `organization Organization` (`onDelete: Cascade`). Constraint: **`@@unique([organizationId, series, financialYear])`** — the idempotent create key (a concurrent first-use loses the `@@unique` with `P2002`, the loser retries the locked `SELECT`).

- **Role / invariant.** Enforces **SEQUENTIAL-NO-GAPS** (SC-003). Each `(org, series, FY)` is an independent series starting at 1. Mutable by design (the counter advances) — no append-only trigger.

## 6. `CreditNote` (NEW, APPEND-ONLY) — `@@map("credit_note")`

A post-issue commercial adjustment against an **immutable invoice**. **APPEND-ONLY** once issued (DB trigger refuses UPDATE/DELETE). Own gap-free `CRN` series; mirrors the source invoice's CGST/SGST/IGST split. The source invoice is **never** mutated.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `String @id @default(uuid())` | PK |
| `organizationId` | `String` | **tenant boundary** |
| `invoiceId` | `String` | the source invoice it credits |
| `creditNoteNumber` | `String` | `CRN/FY2026-27/000001` (gap-free per-supplier series) |
| `reason` | `String?` | optional free-text business note (PII-free) |
| `currency` | `String @default("INR")` | mirrors the invoice |
| `subtotalMinor` | `Int` | pre-tax credited amount |
| `taxRatePercent` | `Int @default(0)` | mirrored from the invoice |
| `taxAmountMinor` | `Int @default(0)` | round-then-sum of the mirrored split |
| `cgstMinor` / `sgstMinor` / `igstMinor` | `Int @default(0)` | mirrored split, minor units |
| `totalMinor` | `Int` | `subtotal + tax` |
| `supplierGstin` | `String?` | immutable snapshot from the source invoice |
| `supplierStateCode` | `String?` | immutable snapshot |
| `placeOfSupplyStateCode` | `String?` | immutable snapshot |
| `isInterState` | `Boolean @default(false)` | mirrored from the source invoice |
| `financialYear` | `String?` | `FY2026-27` (FY of the credit-note issue date) |
| `issuedAt` | `DateTime @default(now())` | |
| `createdAt` | `DateTime @default(now())` | |

Relations: `organization Organization`, `invoice Invoice` (both `onDelete: Cascade`), `lineItems CreditNoteLineItem[]`.
Constraints: **`@@unique([organizationId, creditNoteNumber])`** (per-supplier gap-free CRN series), `@@index([organizationId, issuedAt])`, `@@index([invoiceId])`.
Append-only: `credit_note_no_update` + `credit_note_no_delete` triggers (`append_only.sql:376–383`).

- **Role / invariant.** The only sanctioned post-issue correction. **INVOICE-IMMUTABLE** — crediting an invoice never touches the byte-stable source. Its own series is contiguous (independent of the `INV` series for the same org/FY).

## 7. `CreditNoteLineItem` (NEW, APPEND-ONLY) — `@@map("credit_note_line_item")`

One credited line. **APPEND-ONLY** (DB trigger). No `organizationId` (keyed by `creditNoteId`, written with its `CreditNote` in the issuing transaction — the `InvoiceLineItem` precedent).

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `String @id @default(uuid())` | PK |
| `creditNoteId` | `String` | parent |
| `description` | `String` | what is credited |
| `quantity` | `Int @default(1)` | |
| `unitPriceMinor` | `Int` | minor units |
| `amountMinor` | `Int` | `quantity * unitPriceMinor` |
| `taxRatePercent` | `Int @default(0)` | mirrored rate |
| `cgstMinor` / `sgstMinor` / `igstMinor` | `Int @default(0)` | mirrored per-line split (round-per-line) |

Constraints: `@@index([creditNoteId])`. Relation: `creditNote CreditNote` (`onDelete: Cascade`).
Append-only: `credit_note_line_item_no_update` + `_no_delete` triggers (`append_only.sql:384–391`).

## 8. `InvoiceIrn` (NEW, APPEND-ONLY) — `@@map("invoice_irn")`

The e-invoice IRN stamped onto an invoice by the IRP. **APPEND-ONLY** (DB trigger). **One row per invoice** (`invoiceId @unique` ⇒ the idempotent generation key). **Never mutates the source invoice.**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `String @id @default(uuid())` | PK |
| `organizationId` | `String` | **tenant boundary** |
| `invoiceId` | `String @unique` | the idempotent generation key (one IRN per invoice) |
| `irn` | `String` | the 64-char Invoice Reference Number (a SHA-256-hex HMAC in mock mode) |
| `ackNumber` | `String` | the IRP acknowledgment number (16 digits, derived in mock) |
| `ackDate` | `DateTime` | the IRP acknowledgment timestamp (deterministic in mock) |
| `signedQrPayload` | `String` | the signed QR payload (opaque string) |
| `status` | `String @default("GENERATED")` | `GENERATED` \| `CANCELLED` (later) |
| `createdAt` | `DateTime @default(now())` | |

Relations: `organization Organization`, `invoice Invoice` (both `onDelete: Cascade`). Constraint: `@@index([organizationId])`.
Append-only: `invoice_irn_no_update` + `invoice_irn_no_delete` triggers (`append_only.sql:392–399`).

- **Role / invariant.** Carries the IRN/ack/QR separately from the invoice (the invoice stays byte-stable). The `invoiceId @unique` + the `P2002`-catch in `EInvoiceService` make generation **idempotent** (a re-POST returns the same one row — SC-005). The mock adapter is **deterministic** (same invoice ⇒ same IRN), no network.

---

## 9. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  billingGstProfile  BillingGstProfile?
  invoiceSequences   InvoiceSequence[]
  creditNotes        CreditNote[]
  invoiceIrns        InvoiceIrn[]
}
```

(`Invoice`/`InvoiceLineItem` already related to `Organization` via feature 015; `CreditNoteLineItem` has no org relation — keyed by `creditNoteId`.) No other existing model is touched.

---

## 10. Migration & constraints

- One additive migration `024_gst_invoicing` adds the new columns + the five models + the moved `@@unique([organizationId, invoiceNumber])`.
- The three append-only trigger blocks (`credit_note`, `credit_note_line_item`, `invoice_irn`) are appended both to the migration tail and to [`migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql) (lines 364–400), `to_regclass`-guarded (no-op until the tables exist), reusing the shared `audit_append_only()` function.
- `InvoiceSequence` + `BillingGstProfile` are deliberately **not** trigger-protected (the counter must advance; the profile must be re-settable).
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 024_gst_invoicing`, regenerate the client (`postinstall`), then `pnpm --filter @repo/api-client generate` (regenerates + commits `packages/api-client/src/schema.ts`).
