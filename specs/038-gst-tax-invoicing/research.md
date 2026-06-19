# Research: GST Tax & Compliant Invoicing

**Feature ID:** `038-gst-tax-invoicing`

Brief record of the key decisions made designing the slice, and the alternatives weighed. This slice
adds the India-GST tax layer over **029 (billing & payments)** — which today records only `amountCents`
+ `currency` on `BillingInvoice`, treats those amounts as tax-inclusive, and emits **no outbox event and
has no refund path** (it writes one audit record `billing.payment.settled` on first settlement). Several
decisions below are forced by that grounding reality.

## Decisions

### D1 — GST is a derived tax layer over 029's invoice, not a re-pricing
**Chosen:** a new `gst` module owns a separate `GstTaxInvoice` (+ `GstTaxInvoiceLine`) that references a
settled `BillingInvoice` by id; it never edits `BillingInvoice.amountCents`. The buyer's recorded total
(029's tax-inclusive `amountCents`) is the *grand total*; the taxable base and tax are back-computed from
it for an inclusive line (FR-007/008, clarified). **Alternative:** add `taxCents`/`gstin`/`hsn` columns
onto `BillingInvoice` and mutate it in place. **Why:** 029's `BillingInvoice` is an immutable money record
once paid (its settlement is audited and exactly-once); layering tax in a separate owned aggregate keeps
029's invariants intact, satisfies Art. XII (this capability owns its tables), and lets a finalized tax
invoice be immutable (FR-019) independently of 029.

### D2 — Place-of-supply resolved fail-closed, in the clarified priority order
**Chosen:** a pure `resolvePlaceOfSupply(buyerGstin?, capturedState?, buyerOrgState?)` returns a 2-char GST
state code from (1) the state code embedded in the buyer GSTIN (chars 1–2), else (2) an explicit
captured billing/place-of-supply state, else (3) the buyer organization's registered state; when none
yields a determinate state it returns *indeterminate* and finalization throws
`PlaceOfSupplyUnknownError` → blocks the invoice (FR-003, SC correctness). **Alternative:** default to the
seller's state (treat as intra-state). **Why:** the clarification mandates fail-closed — guessing a state
mis-splits CGST/SGST vs IGST and is a compliance defect; money/compliance correctness beats a silent
default. The seller's registered state comes from the **006** organization profile, captured on the
`SellerTaxProfile` at configuration time.

### D3 — Intra/inter-state split computed in the domain, integer minor units, equal-halves rule
**Chosen:** a pure `computeGst({ grandTotalCents, ratePpm, priceMode, sellerState, placeOfSupply })`
value object. For an inclusive line: `taxable = round(grandTotal / (1 + rate))`, `tax = grandTotal -
taxable`. Intra-state (`sellerState === placeOfSupply`): `cgst = floor(tax/2)`, `sgst = tax - cgst`
(the two halves always sum to `tax`, and to the IGST that an inter-state line would charge — SC-002).
Inter-state: `igst = tax`, no CGST/SGST. All amounts are integer paise (`*_cents`, no floats — same
discipline as 029). Rate stored as **parts-per-million** (`ratePpm`, 18% → 180000) so 18% on odd paise is
exact and configurable fractional rates are representable. **Alternative:** store rate as a float percent
and compute in rupees. **Why:** integer paise + ppm avoids float drift on the equal-halves and
inclusive-reversal invariants (SC-002/003); `tax - cgst` for the second half guarantees the halves sum
exactly even when `tax` is odd.

### D4 — Rate and HSN/SAC are per-product config with platform defaults, snapshotted at finalization
**Chosen:** a `ProductTaxRule` per `(tenantId, courseId)` carries `ratePpm` (default 180000 = 18%),
`hsnSac` (default SAC `999293`), and `priceMode` (`inclusive` default | `exclusive`). At finalization the
*resolved* rate, code, and mode are copied onto the `GstTaxInvoiceLine` so a later config change never
alters an issued invoice (FR-006, FR-019). **Alternative:** resolve rate/HSN live at document-render time.
**Why:** an issued tax invoice must be immutable; snapshotting the resolved values on the line is the only
way the document stays correct after the product's classification changes. Defaults live in a single
`GST_DEFAULTS` const (`RATE_PPM=180000`, `SAC='999293'`).

### D5 — FY-bounded gap-free numbering via an atomic counter row + `SELECT … FOR UPDATE`
**Chosen:** an `InvoiceNumberSeries` row keyed `(tenantId, docType, financialYear)` holds `nextValue`.
Allocation runs inside the finalization `$transaction`: a raw
`UPDATE invoice_number_series SET next_value = next_value + 1 WHERE … RETURNING next_value` (or
`SELECT … FOR UPDATE` then update) returns the sequence atomically, so concurrent finalizations get
distinct contiguous numbers with no gap and no duplicate (FR-009, SC-004). The series row is created
on first use (`INSERT … ON CONFLICT DO NOTHING`). The financial year is computed from the invoice date by
a pure `indianFinancialYear(date)` (Apr 1–Mar 31 → e.g. `2026-27`); a new FY starts a fresh series at 1.
The human number is formatted by `formatInvoiceNumber(template, { prefix, fy, seq })` defaulting to
`{PREFIX}/{FY}/{NNNNNN}` with 6-digit zero-pad. **Alternative:** a Postgres `SEQUENCE` per series, or
`max(seq)+1`. **Why:** a DB `SEQUENCE` is not gap-free under rollback and can't be partitioned per
tenant/FY cleanly; `max+1` races. A row-locked counter is the standard GST-audit-safe gap-free pattern and
keeps the counter transactional with the row insert (so a rolled-back finalization frees the number).
*Important: the number must be allocated only after all fail-closed checks pass, so a blocked finalization
consumes no number.*

### D6 — Finalization is triggered by an outbox event, processed effectively-once
**Chosen:** finalization is driven by a `BillingInvoicePaid` outbox event (single subscriber owned by this
module via the **003** `EventBusPort.register`), and the handler wraps its work in **003** `runOnce(eventId,
'gst.finalize-invoice', …)` so a re-delivered event produces no duplicate invoice or number (FR-014,
SC-006). Because **029 does not currently emit an outbox event** on settlement (it writes only an audit
record), this slice **adds the `appendToOutbox('BillingInvoicePaid', …)` call into 029's settlement
transaction** — a minimal, additive change to `BillingService.pay` in the same `$transaction` as the
invoice `status='paid'` flip. **Alternative:** call the GST finalizer inline from `BillingService.pay`.
**Why:** Art. VII/XIV forbid producing features calling consumers directly and require state-change side
effects to ride the outbox; the event keeps 029 unaware of GST. Effectively-once via `runOnce` plus the
`(tenantId, billingInvoiceId)` unique constraint on `GstTaxInvoice` makes re-delivery a no-op.

### D7 — Refund → credit note, but 029 has no refund path yet
**Chosen:** the credit-note path subscribes to a `BillingPaymentRefunded` outbox event and raises a
`GstCreditNote` referencing the original tax invoice, reversing the same CGST/SGST or IGST split, numbered
from the `CRN` series (FR-013). **Because 029 ships no refund flow today**, this slice adds a thin
`BillingService.refund(invoiceId, idempotencyKey)` settlement-reversal entry that emits
`BillingPaymentRefunded` (mirroring `pay`), so the credit-note consumer has a real trigger. The credit-note
finalizer is itself `runOnce`-guarded and unique on `(tenantId, billingInvoiceId, kind='credit_note')`.
**Alternative:** defer credit notes entirely until 029 grows a refund. **Why:** P3/FR-013 make the
credit note in-scope; the minimal refund-emit is the smallest addition that makes the path testable
without re-architecting 029's money settlement.

### D8 — Bill of Supply when the seller is unregistered/exempt; reverse-charge out of scope
**Chosen:** `SellerTaxProfile.status` ∈ {`registered`, `exempt`, `unregistered`}. When not `registered`,
finalization produces a `GstTaxInvoice` with `docType='bill_of_supply'`, **zero tax**, no CGST/SGST/IGST,
its own `BOS` series, and the document is headed *"Bill of Supply"* (FR-018). Reverse-charge is **not
modeled** — every supply is forward-charge; no `reverseCharge` flag is added at launch. **Alternative:**
add a reserved `reverseCharge` boolean now. **Why:** the clarification explicitly defers reverse-charge to
a later slice; adding an always-false flag is unused surface. A `bill_of_supply` doc-type reuses the same
table/numbering machinery with the tax block suppressed.

### D9 — Async document generation reuses the 003 outbox + 013 object storage (the 020 pattern)
**Chosen:** on finalization the module appends a `TaxInvoiceFinalized` (or `CreditNoteIssued`) outbox event;
a **worker** subscriber renders the PDF off the request path and stores the bytes via the **013**
`ObjectStoragePort` (the `LocalObjectStorage` adapter used by the media module), recording a `documentKey`
+ `documentStatus` on the row. The download route returns **202-style "preparing"** (`documentStatus =
pending`) until the worker sets `ready`, then a signed download; it never errors while preparing
(FR-011/SC-006). Rendering is `runOnce`-guarded so retries produce exactly one document per invoice.
**Alternative:** render the PDF synchronously inside the finalization request. **Why:** this is the
async-document pattern envisioned (and deferred) in **020**, applied here; PDF rendering is long-running
and must stay off the request path (Art. VII). The HTML→PDF render toolchain choice is an open follow-up
(see below) — the contract (status + key + async event) is what this slice fixes.

### D10 — Authorization: admin owns config; buyer supplies only own GSTIN and downloads own docs
**Chosen:** reuse 008 `PolicyService.canManageMembers` (the same admin check 029 uses) to gate
`SellerTaxProfile` and `ProductTaxRule` writes; the buyer GSTIN is captured on the buyer's own checkout
(self-scoped) and the document download is authorized to the invoice's `subscriberId` or an org admin
(FR-016, SC-009). **Alternative:** a new GST-admin role. **Why:** tax config is organization
administration — the existing admin policy already expresses it; a new role is unjustified surface.

### D11 — Validation, tenant scope, audit
**Chosen:** GSTIN inputs validated at the boundary (`ValidationPipe` + a class-validator GSTIN regex
`^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$`); every read/write filters by `tenantId`
(Art. IV); finalizing a tax invoice and issuing a credit note write append-only `AuditRecord`s
(`gst.invoice.finalized`, `gst.credit_note.issued`) via the shared `AUDIT_RECORD` port with actor, number,
and tax totals (FR-017). No new PII class beyond the buyer GSTIN (a business identifier); no extra consent
gate is required — the seller/buyer GSTINs are commercial registration data, not protected personal data,
consistent with 029.

## Open follow-ups (carried, not blocking)
- The concrete HTML→PDF render toolchain and a signed/branded template (D9); 020 deferred the same. The
  contract (async event + `documentStatus`/`documentKey` + object storage) is fixed; the renderer is
  pluggable.
- A richer 029 refund flow (partial refunds, multi-line proration) that this slice's single-event credit
  note would then mirror line-by-line (D7).
- Multi-line invoices: 029's `BillingInvoice` is single-amount, so a tax invoice has **one line** today;
  the `GstTaxInvoiceLine` table is modeled for many so an itemized 029 invoice needs no migration later.
- Reverse-charge supply and a `reverseCharge` flag (D8), explicitly deferred by the clarification.
- E-invoice/IRN (GST e-invoicing portal) registration and QR — out of scope at launch.
- A seller GST returns/summary report (GSTR-1 style aggregation) over the finalized invoices.
