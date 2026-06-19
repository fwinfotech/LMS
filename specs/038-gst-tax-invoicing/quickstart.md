# Quickstart: GST Tax & Compliant Invoicing

**Feature ID:** `038-gst-tax-invoicing`

Demonstrates the slice end-to-end: configure a seller + a product tax rule, settle a 029 invoice and watch
a compliant tax invoice be finalized (split + gap-free number + audit), re-deliver to prove no duplicate,
refund to raise a credit note, poll the async document until ready, and exercise the fail-closed and
tenant-isolation negative paths.

## Prerequisites
- A running `apps/api` and `apps/worker` against local Postgres (see the run-full-stack-locally memory),
  with the outbox relay/worker running so finalization and document-render events are dispatched.
- A tenant with an org admin (008), a priced course (029 `BillingProduct`), and a learner who can check out.
- `TEST_DATABASE_URL` set for the integration/invariant suites (see local-postgres-db-tests memory).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- gst
# the async PDF renderer subscriber
pnpm --filter @repo/worker test -- gst
# or the whole gate (typecheck + lint + build + unit + integration + invariants)
pnpm gate
# the hard-gated invariant suite alone
pnpm test:invariants:gate
```
`apps/api/src/modules/gst/gst.integration.test.ts` and `gst.invariant.test.ts` run against
`TEST_DATABASE_URL` and are skipped when no test DB is configured. The unit suites (`compute-gst.test.ts`,
`place-of-supply.test.ts`, `financial-year.test.ts`, `invoice-number.test.ts`) are pure and always run.

## Demo over HTTP
Authenticate as the org admin (obtain a token via `/v1/auth/login`); set `Authorization`/`X-Org-Id` as
usual.

1. Configure the seller's GST registration:
   ```
   PUT /v1/gst/seller-profile
   { "status": "registered", "gstin": "27ABCDE1234F1Z5", "registeredStateCode": "27",
     "legalName": "Acme Learning Pvt Ltd" }
   → 200 { ...profile }
   ```
2. Set the course's tax rule (or accept the defaults — 18% / SAC 999293 / inclusive):
   ```
   PUT /v1/gst/products/{courseId}/tax-rule
   { "ratePpm": 180000, "hsnSac": "999293", "priceMode": "inclusive" }
   → 200 { ...rule }
   ```
3. (Buyer) supply an optional buyer GSTIN / place-of-supply on the open 029 invoice:
   ```
   PUT /v1/gst/invoices/{billingInvoiceId}/buyer-details
   { "buyerGstin": "29ABCDE1234F1Z5", "placeOfSupplyStateCode": "29" }
   → 200
   ```
4. Settle the 029 invoice the normal way (`POST /v1/billing/pay`). This emits `BillingInvoicePaid`; the GST
   subscriber finalizes a tax invoice. Read it:
   ```
   GET /v1/gst/invoices/{invoiceId}
   → 200 {
       "docType": "tax_invoice", "number": "INV/2026-27/000001",
       "supplyType": "inter_state",              # seller 27, place-of-supply 29
       "taxableCents": <grandTotal/1.18>, "igstCents": <tax>, "cgstCents": 0, "sgstCents": 0,
       "grandTotalCents": <unchanged 029 amount>, ...lines with hsnSac 999293
     }
   ```
   With a same-state buyer (place-of-supply `27`) the same settlement yields `supplyType: "intra_state"`
   with equal `cgstCents`/`sgstCents` that sum to what `igstCents` would have been (SC-002).
5. Poll the async document — it is prepared off the request path and never errors while preparing:
   ```
   GET /v1/gst/invoices/{invoiceId}/document
   → 202 { "status": "pending", "retryAfterMs": 1500 }   # before the worker renders
   → 200 { "status": "ready", "downloadUrl": "<signed url>" }  # after
   ```
6. Refund the purchase (`POST /v1/billing/refund` — added by this slice) → emits `BillingPaymentRefunded`;
   a credit note reverses the same split:
   ```
   GET /v1/gst/invoices?type=credit_note
   → 200 { items: [{ "number": "CRN/2026-27/000001", "totalTaxCents": <same as the invoice>, ... }] }
   ```

## Negative & isolation paths
- **Gap-free under concurrency:** finalize several invoices for the org concurrently (the invariant test
  fires many `BillingInvoicePaid` events in parallel) → numbers are contiguous `000001..00000N` with **no
  gaps, no duplicates** (SC-004).
- **No re-pricing:** the tax invoice `grandTotalCents` equals the original 029 `amountCents` — the buyer's
  total is unchanged by adding tax (SC-003).
- **Fail-closed place-of-supply:** clear the buyer GSTIN, the captured state, and the buyer-org state, then
  settle → finalization is **blocked** with `PlaceOfSupplyUnknownError`, **no invoice number is consumed**,
  and the next successful finalization still gets the next contiguous number (FR-003, INV-3).
- **Bill of Supply:** set the seller `status: "unregistered"`, settle → a `bill_of_supply` document headed
  "Bill of Supply" with zero tax, no split, from the `BOS` series (FR-018).
- **Idempotent re-delivery:** re-dispatch the same `BillingInvoicePaid` event → no second tax invoice, no
  second number, no duplicate audit (FR-014, SC-006).
- **Issued-immutable:** `PUT .../buyer-details` after finalization → `409 GstInvalidStateError` (FR-019).
- **Admin-only config:** a non-admin calls `PUT /v1/gst/seller-profile` → `403 GstForbiddenError`
  (SC-009).
- **Tenant isolation:** read/download an invoice under a different organization → `404`/`403`; the counter,
  invoices, and credit notes are never shared across orgs (SC-007).

## Cross-module check
After step 4, an `AuditRecord` `gst.invoice.finalized` exists (actor, number, `taxableCents`,
`totalTaxCents`) in the 025 append-only trail; after step 6, `gst.credit_note.issued`. The 029 settlement
path is unchanged for the buyer (same `amountCents`), confirming the GST layer is additive.
