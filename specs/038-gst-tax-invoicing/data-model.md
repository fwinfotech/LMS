# Data Model: GST Tax & Compliant Invoicing

**Feature ID:** `038-gst-tax-invoicing`
Extends **029 (billing & payments)** — references the built `BillingInvoice` (`amountCents` + `currency`,
treated tax-inclusive) by id; never mutates it. New tables live in
`packages/database/prisma/schema.prisma`; the `gst` module owns them.

## Entities

### SellerTaxProfile
An organization's GST registration. One per organization (`tenantId`). Decides the seller side of every
document and whether a **Tax Invoice** or a **Bill of Supply** is produced.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV); unique |
| `status` | enum | `registered` \| `exempt` \| `unregistered` (default `unregistered`) |
| `gstin` | string? | 15-char GSTIN; required when `status='registered'`, else null |
| `registeredStateCode` | string(2)? | GST state code of the seller (from 006 org state); decides intra/inter-state |
| `legalName` | string | seller name printed on the document |
| `numberTemplate` | string | default `{PREFIX}/{FY}/{NNNNNN}` |
| `invoicePrefix` | string | default `INV` |
| `creditNotePrefix` | string | default `CRN` |
| `billOfSupplyPrefix` | string | default `BOS` |
| `createdAt` / `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete (Art. IX) |

### ProductTaxRule
The GST rate, HSN/SAC classification, and price-mode for a sold product/course. Per `(tenantId, courseId)`;
falls back to platform defaults when unset.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `courseId` | UUID | the priced course (matches 029 `BillingProduct.courseId`) |
| `ratePpm` | int | GST rate in parts-per-million (18% → `180000`); default `180000` |
| `hsnSac` | string | HSN/SAC code; default SAC `999293` |
| `priceMode` | enum | `inclusive` (default) \| `exclusive` |
| `createdAt` / `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete |

### GstTaxInvoice
The finalized, immutable tax document for one settled `BillingInvoice`. Also models the **Bill of Supply**
(`docType='bill_of_supply'`, tax block null). One per `(tenantId, billingInvoiceId)`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `billingInvoiceId` | UUID | the settled 029 invoice (unique with tenant) |
| `subscriberId` | UUID | the buyer (from 029 invoice) |
| `docType` | enum | `tax_invoice` \| `bill_of_supply` |
| `seriesId` | UUID | the `InvoiceNumberSeries` that issued the number |
| `seqValue` | int | the raw sequence within the series/FY |
| `number` | string | human number, e.g. `INV/2026-27/000123`; unique with tenant |
| `financialYear` | string | e.g. `2026-27` |
| `invoiceDate` | timestamp (UTC) | finalization date |
| `sellerGstin` | string? | snapshot of seller GSTIN at finalization |
| `sellerStateCode` | string(2)? | snapshot of seller state |
| `sellerLegalName` | string | snapshot |
| `buyerGstin` | string? | optional buyer GSTIN (FR-005) |
| `placeOfSupplyStateCode` | string(2) | resolved per FR-003 |
| `supplyType` | enum | `intra_state` \| `inter_state` \| `none` (none for bill_of_supply) |
| `taxableCents` | int | sum of line taxable values (paise) |
| `cgstCents` | int | 0 unless intra-state |
| `sgstCents` | int | 0 unless intra-state |
| `igstCents` | int | 0 unless inter-state |
| `totalTaxCents` | int | `cgst+sgst+igst`; 0 for bill_of_supply |
| `grandTotalCents` | int | equals 029 `BillingInvoice.amountCents` (no re-pricing) |
| `currency` | string | `INR` |
| `documentStatus` | enum | `pending` \| `ready` \| `failed` (default `pending`) |
| `documentKey` | string? | object-storage key (013) once rendered |
| `createdAt` | timestamp (UTC) | |

Issued tax fields, `number`, and `invoiceDate` are **immutable** (FR-019) — only `documentStatus`/
`documentKey` mutate (async render). No `updatedAt`/`deletedAt` on the issued record (append-only-in-spirit;
corrections flow via a credit note).

### GstTaxInvoiceLine
A line of a tax invoice with its snapshotted classification + per-line tax. Modeled as many for future
itemized 029 invoices; today exactly one per invoice.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `invoiceId` | UUID | parent `GstTaxInvoice` |
| `description` | string | e.g. the course title |
| `hsnSac` | string | snapshot of resolved code (FR-006) |
| `ratePpm` | int | snapshot of resolved rate |
| `priceMode` | enum | `inclusive` \| `exclusive` (snapshot) |
| `lineGrandTotalCents` | int | inclusive line total billed |
| `taxableCents` | int | back-computed (inclusive) or base (exclusive) |
| `cgstCents` / `sgstCents` / `igstCents` | int | per-line split |

### GstCreditNote
The tax-reversing document raised on refund (FR-013). References the original `GstTaxInvoice`; own series.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `taxInvoiceId` | UUID | original `GstTaxInvoice` referenced/reversed |
| `billingInvoiceId` | UUID | the refunded 029 invoice (unique with tenant for credit_note kind) |
| `seriesId` | UUID | the `CRN` series |
| `seqValue` | int | sequence within series/FY |
| `number` | string | e.g. `CRN/2026-27/000007`; unique with tenant |
| `financialYear` | string | |
| `issueDate` | timestamp (UTC) | |
| `taxableCents` / `cgstCents` / `sgstCents` / `igstCents` / `totalTaxCents` / `grandTotalCents` | int | reversed amounts (same split) |
| `currency` | string | `INR` |
| `documentStatus` | enum | `pending` \| `ready` \| `failed` |
| `documentKey` | string? | |
| `createdAt` | timestamp (UTC) | |

### InvoiceNumberSeries
A named, per-organization, FY-bounded gap-free counter (FR-009). One row per
`(tenantId, docType, financialYear)`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `docType` | enum | `tax_invoice` \| `credit_note` \| `bill_of_supply` |
| `financialYear` | string | e.g. `2026-27` |
| `nextValue` | int | next sequence to allocate (starts at 1) |
| `createdAt` / `updatedAt` | timestamp (UTC) | |

## Value objects

- **GstRate (`ratePpm`)** — rate in parts-per-million (`180000` = 18%); integer, default `180000`.
- **PlaceOfSupply** — a 2-char GST state code resolved by the pure
  `resolvePlaceOfSupply(buyerGstin?, capturedState?, buyerOrgState?)` (FR-003); returns *indeterminate*
  when none resolves (→ fail closed).
- **GstComputation** — the pure `computeGst({ grandTotalCents, ratePpm, priceMode, sellerState,
  placeOfSupply })` → `{ taxableCents, cgstCents, sgstCents, igstCents, totalTaxCents, supplyType }`.
  Inclusive: `taxable = round(grandTotal / (1 + ratePpm/1e6))`, `tax = grandTotal − taxable`. Exclusive:
  `taxable = grandTotal`, `tax = round(taxable * ratePpm/1e6)`. Intra: `cgst = floor(tax/2)`,
  `sgst = tax − cgst`. Inter: `igst = tax`. All integer paise.
- **FinancialYear** — `indianFinancialYear(date)`: month ≥ Apr → `YYYY-(YY+1)`, else `(YYYY-1)-YY`.
- **InvoiceNumber** — `formatInvoiceNumber(template, { prefix, fy, seq })`; default template
  `{PREFIX}/{FY}/{NNNNNN}`, `seq` zero-padded to 6.
- **GstinStateCode** — `gstin.slice(0, 2)` (first two chars are the state code).

## Read models

- **TaxInvoiceView** — the document payload: heading (`Tax Invoice`/`Bill of Supply`), seller block
  (name/GSTIN/state), buyer block (+GSTIN when present), number/date, lines (HSN/SAC, taxable, rate, tax),
  the CGST/SGST or IGST split, total tax + grand total — all in locale-correct INR via **007**
  `formatCurrency` (FR-010/012).
- **DocumentStatusView** — `{ status: 'pending'|'ready'|'failed', downloadUrl?: string }` returned by the
  download route; `pending` returns a "being prepared" response, never an error (FR-011).

## Invariants

- **INV-1 SPLIT-SUM** — for any taxed line, `cgst + sgst === tax` (intra) and equals `igst` an inter-state
  line would charge; the second half is `tax − cgst` so the sum is exact for odd `tax` (FR-002, SC-002).
- **INV-2 NO-REPRICE** — `GstTaxInvoice.grandTotalCents === BillingInvoice.amountCents` for an inclusive
  price; introducing tax never changes the buyer's total (FR-007/008, SC-003).
- **INV-3 FAIL-CLOSED POS** — finalization with an indeterminate place-of-supply is blocked
  (`PlaceOfSupplyUnknownError`) and allocates **no** invoice number (FR-003).
- **INV-4 GAP-FREE NUMBERING** — numbers within `(tenant, docType, FY)` are contiguous from 1 with no gaps
  and no duplicates, even under concurrent finalization; enforced by the row-locked counter + the
  `(tenantId, number)` unique constraint (FR-009, SC-004).
- **INV-5 FY-RESET** — a new Indian financial year starts a fresh series at 1 (FR-009).
- **INV-6 ONE-INVOICE-PER-SETTLEMENT** — at most one `GstTaxInvoice` per `(tenantId, billingInvoiceId)`
  (unique constraint) and one credit note per refund; `runOnce` + the unique constraint make a re-delivered
  event a no-op (FR-014, SC-006).
- **INV-7 ISSUED-IMMUTABLE** — once finalized, tax amounts, number, and date are never updated; only
  `documentStatus`/`documentKey` change (FR-019, SC-008).
- **INV-8 CREDIT-NOTE-REVERSES** — a credit note reverses the same split as its referenced tax invoice and
  carries its own sequential number (FR-013, SC-005).
- **INV-9 BILL-OF-SUPPLY-NO-TAX** — an unregistered/exempt seller's document has zero tax, no split, and a
  `Bill of Supply` heading (FR-018).
- **INV-10 TENANT-ISOLATION** — every read/write filters by `tenantId`; no cross-org read/number/document
  (FR-015, SC-007).

## Domain events

Appended to the **003** transactional outbox in the same `$transaction` as the state change (Art. XIV);
each has a single subscriber owner.

- **Consumed (triggers):**
  - **`BillingInvoicePaid`** — produced by 029's settlement (this slice **adds** the emit into
    `BillingService.pay`); subscriber: GST finalizer.
  - **`BillingPaymentRefunded`** — produced by 029's refund-reversal (this slice **adds** a minimal emit);
    subscriber: GST credit-note finalizer.
- **Produced:**
  - **`TaxInvoiceFinalized`** — payload `{ invoiceId, number, docType, totalTaxCents }`; subscriber: the
    worker PDF renderer. (Also raised as `BillOfSupplyFinalized`-equivalent via the same event with
    `docType='bill_of_supply'`.)
  - **`CreditNoteIssued`** — payload `{ creditNoteId, number, taxInvoiceId, totalTaxCents }`; subscriber:
    the worker PDF renderer.
- **Audit (append-only via `AUDIT_RECORD`):** `gst.invoice.finalized` and `gst.credit_note.issued` with
  actor, tenant, resource id, `{ number, taxableCents, totalTaxCents }` (FR-017).

## Prisma models

```prisma
model SellerTaxProfile {
  id                  String    @id @default(uuid(7)) @db.Uuid
  tenantId            String    @unique @map("tenant_id") @db.Uuid
  status              String    @default("unregistered")               // registered|exempt|unregistered
  gstin               String?
  registeredStateCode String?   @map("registered_state_code")
  legalName           String    @map("legal_name")
  numberTemplate      String    @default("{PREFIX}/{FY}/{NNNNNN}") @map("number_template")
  invoicePrefix       String    @default("INV") @map("invoice_prefix")
  creditNotePrefix    String    @default("CRN") @map("credit_note_prefix")
  billOfSupplyPrefix  String    @default("BOS") @map("bill_of_supply_prefix")
  createdAt           DateTime  @default(now()) @map("created_at")
  updatedAt           DateTime  @updatedAt @map("updated_at")
  deletedAt           DateTime? @map("deleted_at")
  @@map("seller_tax_profile")
}

model ProductTaxRule {
  id         String    @id @default(uuid(7)) @db.Uuid
  tenantId   String    @map("tenant_id") @db.Uuid
  courseId   String    @map("course_id") @db.Uuid
  ratePpm    Int       @default(180000) @map("rate_ppm")
  hsnSac     String    @default("999293") @map("hsn_sac")
  priceMode  String    @default("inclusive") @map("price_mode")        // inclusive|exclusive
  createdAt  DateTime  @default(now()) @map("created_at")
  updatedAt  DateTime  @updatedAt @map("updated_at")
  deletedAt  DateTime? @map("deleted_at")
  @@unique([tenantId, courseId])
  @@map("product_tax_rule")
}

model GstTaxInvoice {
  id                     String   @id @default(uuid(7)) @db.Uuid
  tenantId               String   @map("tenant_id") @db.Uuid
  billingInvoiceId       String   @map("billing_invoice_id") @db.Uuid
  subscriberId           String   @map("subscriber_id") @db.Uuid
  docType                String   @map("doc_type")                     // tax_invoice|bill_of_supply
  seriesId               String   @map("series_id") @db.Uuid
  seqValue               Int      @map("seq_value")
  number                 String
  financialYear          String   @map("financial_year")
  invoiceDate            DateTime @map("invoice_date")
  sellerGstin            String?  @map("seller_gstin")
  sellerStateCode        String?  @map("seller_state_code")
  sellerLegalName        String   @map("seller_legal_name")
  buyerGstin             String?  @map("buyer_gstin")
  placeOfSupplyStateCode String   @map("place_of_supply_state_code")
  supplyType             String   @map("supply_type")                  // intra_state|inter_state|none
  taxableCents           Int      @map("taxable_cents")
  cgstCents              Int      @default(0) @map("cgst_cents")
  sgstCents              Int      @default(0) @map("sgst_cents")
  igstCents              Int      @default(0) @map("igst_cents")
  totalTaxCents          Int      @map("total_tax_cents")
  grandTotalCents        Int      @map("grand_total_cents")
  currency               String   @default("INR")
  documentStatus         String   @default("pending") @map("document_status")
  documentKey            String?  @map("document_key")
  createdAt              DateTime @default(now()) @map("created_at")
  lines                  GstTaxInvoiceLine[]
  @@unique([tenantId, billingInvoiceId])                              // INV-6
  @@unique([tenantId, number])                                        // INV-4
  @@index([tenantId, subscriberId])
  @@map("gst_tax_invoice")
}

model GstTaxInvoiceLine {
  id                 String  @id @default(uuid(7)) @db.Uuid
  tenantId           String  @map("tenant_id") @db.Uuid
  invoiceId          String  @map("invoice_id") @db.Uuid
  description        String
  hsnSac             String  @map("hsn_sac")
  ratePpm            Int     @map("rate_ppm")
  priceMode          String  @map("price_mode")
  lineGrandTotalCents Int    @map("line_grand_total_cents")
  taxableCents       Int     @map("taxable_cents")
  cgstCents          Int     @default(0) @map("cgst_cents")
  sgstCents          Int     @default(0) @map("sgst_cents")
  igstCents          Int     @default(0) @map("igst_cents")
  invoice            GstTaxInvoice @relation(fields: [invoiceId], references: [id])
  @@index([tenantId, invoiceId])
  @@map("gst_tax_invoice_line")
}

model GstCreditNote {
  id               String   @id @default(uuid(7)) @db.Uuid
  tenantId         String   @map("tenant_id") @db.Uuid
  taxInvoiceId     String   @map("tax_invoice_id") @db.Uuid
  billingInvoiceId String   @map("billing_invoice_id") @db.Uuid
  seriesId         String   @map("series_id") @db.Uuid
  seqValue         Int      @map("seq_value")
  number           String
  financialYear    String   @map("financial_year")
  issueDate        DateTime @map("issue_date")
  taxableCents     Int      @map("taxable_cents")
  cgstCents        Int      @default(0) @map("cgst_cents")
  sgstCents        Int      @default(0) @map("sgst_cents")
  igstCents        Int      @default(0) @map("igst_cents")
  totalTaxCents    Int      @map("total_tax_cents")
  grandTotalCents  Int      @map("grand_total_cents")
  currency         String   @default("INR")
  documentStatus   String   @default("pending") @map("document_status")
  documentKey      String?  @map("document_key")
  createdAt        DateTime @default(now()) @map("created_at")
  @@unique([tenantId, billingInvoiceId])                              // one credit note per refunded invoice
  @@unique([tenantId, number])
  @@index([tenantId, taxInvoiceId])
  @@map("gst_credit_note")
}

model InvoiceNumberSeries {
  id            String   @id @default(uuid(7)) @db.Uuid
  tenantId      String   @map("tenant_id") @db.Uuid
  docType       String   @map("doc_type")                            // tax_invoice|credit_note|bill_of_supply
  financialYear String   @map("financial_year")
  nextValue     Int      @default(1) @map("next_value")
  createdAt     DateTime @default(now()) @map("created_at")
  updatedAt     DateTime @updatedAt @map("updated_at")
  @@unique([tenantId, docType, financialYear])                       // INV-4/INV-5
  @@map("invoice_number_series")
}
```

## Indexes

- `seller_tax_profile` — `@@unique([tenantId])` (one profile per org).
- `product_tax_rule` — `@@unique([tenantId, courseId])` (one rule per course).
- `gst_tax_invoice` — `@@unique([tenantId, billingInvoiceId])` (INV-6), `@@unique([tenantId, number])`
  (INV-4), `@@index([tenantId, subscriberId])` (buyer downloads).
- `gst_credit_note` — `@@unique([tenantId, billingInvoiceId])`, `@@unique([tenantId, number])`,
  `@@index([tenantId, taxInvoiceId])`.
- `invoice_number_series` — `@@unique([tenantId, docType, financialYear])` — the counter row locked during
  allocation (`SELECT … FOR UPDATE` / `UPDATE … RETURNING`).

## Migration notes

- One Prisma migration adds the seven tables above; no change to 029's `billing_invoice` shape.
- **029 settlement emit:** a code-only change to `BillingService.pay` adds
  `appendToOutbox('BillingInvoicePaid', …)` inside its existing settlement `$transaction` (no schema
  change). A minimal `BillingService.refund` emits `BillingPaymentRefunded` (D7).
- Issued tax invoices / credit notes are effectively append-only (no soft-delete column; corrections via
  credit note per FR-019). `seller_tax_profile` and `product_tax_rule` carry `deletedAt` for soft-delete
  (Art. IX). No append-only trigger is added by this feature; the audit trail is the 025 append-only store
  reached via the `AUDIT_RECORD` port, and the outbox table is reused from 003.
