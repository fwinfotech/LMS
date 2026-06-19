# Contracts: GST Tax & Compliant Invoicing — REST routes + internal contracts

**Feature ID:** `038-gst-tax-invoicing`

All HTTP routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization (`tenantId`) and principal from the authenticated `Principal` (008). OpenAPI tag: `gst`.
Inputs validated by the global `ValidationPipe` (`whitelist`/`forbidNonWhitelisted`, Art. XVIII); GSTIN
fields validated by a GSTIN regex DTO rule. Errors carry machine-readable codes + correlation IDs (Art. X);
finalization/credit-note are **not** HTTP-initiated (they ride outbox events), so the only non-idempotent
buyer/admin POSTs are config writes, which are upserts.

## Seller tax profile (admin)

### Set / update the organization's GST registration
```
PUT /v1/gst/seller-profile
```
Records the seller's `status` (`registered`|`exempt`|`unregistered`), `gstin` + `registeredStateCode`
(required when registered), `legalName`, and optional numbering template/prefixes (FR-004). Upsert —
idempotent, so no `Idempotency-Key` required.

- **Auth:** org admin (`PolicyService.canManageMembers`).
- **Request:**
  ```json
  { "status": "registered", "gstin": "27ABCDE1234F1Z5", "registeredStateCode": "27",
    "legalName": "Acme Learning Pvt Ltd", "invoicePrefix": "INV", "creditNotePrefix": "CRN" }
  ```
- **Success:** `200 OK` with the stored `SellerTaxProfile`.
- **Errors:** `403 Forbidden` (`GstForbiddenError`, not an admin); `422` validation (invalid GSTIN, or
  `status=registered` with no GSTIN/state).

### Read the organization's GST registration
```
GET /v1/gst/seller-profile
```
- **Auth:** org admin. **Success:** `200 OK` with the profile (or a default `unregistered` view if unset).

## Product tax rule (admin)

### Set the rate / HSN-SAC / price-mode for a course
```
PUT /v1/gst/products/{courseId}/tax-rule
```
Per-product rate (`ratePpm`, default `180000`=18%), `hsnSac` (default `999293`), and `priceMode`
(`inclusive` default | `exclusive`) (FR-001/006/007). Upsert on `(tenantId, courseId)`.

- **Auth:** org admin.
- **Request:** `{ "ratePpm": 180000, "hsnSac": "999293", "priceMode": "inclusive" }`
- **Success:** `200 OK` with the stored `ProductTaxRule`.
- **Errors:** `403 Forbidden` (non-admin); `422` validation (negative rate, blank code, bad mode).

### Read a course's tax rule (resolved with defaults)
```
GET /v1/gst/products/{courseId}/tax-rule
```
- **Auth:** org admin. **Success:** `200 OK` with the rule (platform defaults applied when unset).

## Buyer GSTIN at checkout (buyer, self-scoped)

### Supply / update the buyer's own GSTIN + place-of-supply for an open invoice
```
PUT /v1/gst/invoices/{billingInvoiceId}/buyer-details
```
The buyer optionally supplies their own GSTIN and/or an explicit place-of-supply (billing) state on their
own settled/open 029 invoice (FR-005, FR-003 source 2). Buyer-scoped: only the invoice's `subscriberId`
(or an admin) may set it.

- **Auth:** the invoice's buyer (self) or org admin.
- **Request:** `{ "buyerGstin": "29ABCDE1234F1Z5", "placeOfSupplyStateCode": "29" }` (both optional).
- **Success:** `200 OK`.
- **Errors:** `403 Forbidden` (not the buyer/admin); `404` (no such invoice in this org); `422` (bad GSTIN
  format); `409` (`GstInvalidStateError`) if the tax invoice is already finalized (buyer details are then
  immutable, FR-019).

## Tax invoice & credit note (buyer or seller — read/download)

### List my tax invoices / credit notes
```
GET /v1/gst/invoices?type=tax_invoice|credit_note&page&pageSize
```
Paginated (Art. X). A buyer sees their own; an admin sees the organization's.

- **Auth:** authenticated; buyer self-scoped, admin org-scoped.
- **Success:** `200 OK` `{ items: TaxInvoiceSummary[], page, pageSize, total }`.

### Read one tax invoice (full view)
```
GET /v1/gst/invoices/{invoiceId}
```
- **Auth:** the invoice buyer or org admin (`GstForbiddenError` otherwise).
- **Success:** `200 OK` with `TaxInvoiceView` (heading, seller/buyer blocks, number/date, lines with
  HSN/SAC + taxable + rate + tax, CGST/SGST or IGST split, totals — INR-formatted, FR-012).
- **Errors:** `403`, `404`.

### Download the rendered document (async, never errors while preparing)
```
GET /v1/gst/invoices/{invoiceId}/document
GET /v1/gst/credit-notes/{creditNoteId}/document
```
Returns the document download when `documentStatus='ready'`, otherwise a **"preparing"** response — never
an error while the worker renders (FR-011, SC-006).

- **Auth:** the invoice/credit-note buyer or org admin.
- **Success (ready):** `200 OK` `{ "status": "ready", "downloadUrl": "<signed object-storage url>" }`.
- **Success (preparing):** `202 Accepted` `{ "status": "pending", "retryAfterMs": 1500 }` (machine-readable
  `status` so the client polls; not an error).
- **Errors:** `403`, `404`; `409` (`status='failed'`) only when render permanently failed after retries.

## Internal contracts (non-HTTP)

### Events consumed (this module is the single subscriber owner — Art. XIV)
- **`BillingInvoicePaid`** — emitted by **029** `BillingService.pay` (this slice **adds** the
  `appendToOutbox('BillingInvoicePaid', …)` into its settlement `$transaction`). Handler:
  `GstFinalizationService.finalizeFromPaidInvoice`, wrapped in **003** `runOnce(eventId,
  'gst.finalize-invoice', …)` so re-delivery is a no-op (FR-014). Payload:
  `{ billingInvoiceId, tenantId, subscriberId, amountCents, currency, courseId }`.
- **`BillingPaymentRefunded`** — emitted by **029** `BillingService.refund` (added by this slice). Handler:
  `GstCreditNoteService.issueFromRefund`, `runOnce(eventId, 'gst.credit-note', …)`. Payload:
  `{ billingInvoiceId, tenantId, amountCents }`.

### Events produced
- **`TaxInvoiceFinalized`** — `{ invoiceId, number, docType, totalTaxCents }`; single subscriber: the
  **worker** PDF renderer (`GstDocumentRenderer`), `runOnce(eventId, 'gst.render-invoice', …)`, writes
  bytes via the 013 `ObjectStoragePort`, sets `documentStatus='ready'` + `documentKey`.
- **`CreditNoteIssued`** — `{ creditNoteId, number, taxInvoiceId, totalTaxCents }`; subscriber: the same
  renderer.

### Ports
- **`PlaceOfSupplyResolverPort`** (internal pure function `resolvePlaceOfSupply`) — fail-closed (FR-003).
- **`ObjectStoragePort`** (reused from 013/media) — store + sign the rendered PDF.
- **`AuditRecordPort`** (`AUDIT_RECORD`, shared-kernel) — `gst.invoice.finalized`,
  `gst.credit_note.issued` (FR-017).
- **`PolicyService`** (008) — `canManageMembers` for admin config writes (FR-016).
- **`Clock` / `IdGenerator`** (shared-kernel) — injected for deterministic dates/ids.

### Config / defaults
- `GST_DEFAULTS = { RATE_PPM: 180000, SAC: '999293', NUMBER_TEMPLATE: '{PREFIX}/{FY}/{NNNNNN}',
  INVOICE_PREFIX: 'INV', CREDIT_NOTE_PREFIX: 'CRN', BILL_OF_SUPPLY_PREFIX: 'BOS' }`.

## Typed errors (summary)

| Code | HTTP | When |
|---|---|---|
| `GstForbiddenError` | 403 | non-admin config write / reading another's document (FR-016) |
| `GstInvalidStateError` | 409 | editing buyer details after finalization (FR-019) |
| `PlaceOfSupplyUnknownError` | 422 (finalization-blocking) | fail-closed POS at finalization (FR-003) — surfaced on the finalize path / document status, not a buyer HTTP call |
| validation | 422 | bad GSTIN/rate/code/mode (Art. XVIII) |
| not-found | 404 | unknown invoice/credit-note in this org |
| render-failed | 409 | document permanently failed after retries |

## Deferred (not in this release)
- E-invoice / IRN registration + QR (GST e-invoicing portal). (inferred)
- A GSTR-1-style seller returns/summary endpoint over finalized invoices. (inferred)
- Multi-line itemized invoices (029 is single-amount today; the line table is ready). (inferred)
- A reverse-charge supply flag — explicitly deferred by the clarification.
- OpenAPI emit + `@repo/api-client` regeneration for the `gst` tag is a batched follow-up, consistent with
  029's deferral; routes are exercised by the integration/invariant suites. (inferred)
