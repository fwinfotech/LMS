# Tasks: GST Tax & Compliant Invoicing

**Feature ID:** `038-gst-tax-invoicing` · plan: `specs/038-gst-tax-invoicing/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/gst` with `domain/`/`application/`/`infrastructure/`/
  `presentation/` folders and `gst.tokens.ts` (`SELLER_TAX_PROFILE_REPOSITORY`,
  `PRODUCT_TAX_RULE_REPOSITORY`, `GST_TAX_INVOICE_REPOSITORY`, `GST_CREDIT_NOTE_REPOSITORY`,
  `INVOICE_NUMBER_ALLOCATOR`, `OBJECT_STORAGE`, `AUDIT_RECORD`, `POLICY_SERVICE`); add `GST_DEFAULTS`
  const (`RATE_PPM: 180000`, `SAC: '999293'`, `NUMBER_TEMPLATE: '{PREFIX}/{FY}/{NNNNNN}'`,
  `INVOICE_PREFIX: 'INV'`, `CREDIT_NOTE_PREFIX: 'CRN'`, `BILL_OF_SUPPLY_PREFIX: 'BOS'`) in
  `apps/api/src/modules/gst/gst.defaults.ts`. [BILLING-GST]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `SellerTaxProfile`, `ProductTaxRule`, `GstTaxInvoice`,
  `GstTaxInvoiceLine`, `GstCreditNote`, `InvoiceNumberSeries` to
  `packages/database/prisma/schema.prisma` per data-model.md (uuid(7); `@@unique([tenantId])` on profile;
  `@@unique([tenantId, courseId])` on rule; `@@unique([tenantId, billingInvoiceId])` (INV-6) +
  `@@unique([tenantId, number])` (INV-4) + `@@index([tenantId, subscriberId])` on invoice;
  `@@index([tenantId, invoiceId])` on line; `@@unique([tenantId, billingInvoiceId])` +
  `@@unique([tenantId, number])` + `@@index([tenantId, taxInvoiceId])` on credit note;
  `@@unique([tenantId, docType, financialYear])` (INV-4/INV-5) on series); generate one migration; add the
  six new tables to the test-harness TRUNCATE list. [BILLING-GST]
- [ ] T011 [test] Integration/invariant test in `gst.invariant.test.ts`: the `(tenantId, billingInvoiceId)`
  unique blocks a second tax invoice for the same settlement (INV-6); `(tenantId, number)` unique blocks a
  duplicate number (INV-4); a cross-tenant query returns 0 rows (INV-10). [BILLING-GST]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `computeGst({ grandTotalCents, ratePpm, priceMode, supplyType })` in
  `apps/api/src/modules/gst/domain/compute-gst.ts` → `{ taxableCents, cgstCents, sgstCents, igstCents,
  totalTaxCents }`. Inclusive: `taxable = round(grandTotal / (1 + ratePpm/1e6))`, `tax = grandTotal −
  taxable`; exclusive: `taxable = grandTotal`, `tax = round(taxable * ratePpm/1e6)`; intra: `cgst =
  floor(tax/2)`, `sgst = tax − cgst`; inter: `igst = tax`; all integer paise. [BILLING-GST]
- [ ] T021 [test] Unit `compute-gst.test.ts`: equal-halves with `sgst = tax − cgst` for odd tax (INV-1);
  inclusive reversal keeps grand total unchanged (INV-2); split-sum equals the IGST a cross-state line
  would charge (INV-1/SC-002); zero-rate yields zero tax. [BILLING-GST]
- [ ] T022 [domain] `resolvePlaceOfSupply(buyerGstin?, capturedState?, buyerOrgState?)` in
  `apps/api/src/modules/gst/domain/resolve-place-of-supply.ts` — priority GSTIN-state-code →
  captured state → buyer-org state; returns `indeterminate` when none resolves (FR-003 fail-closed); plus
  `supplyTypeFor(sellerState, placeOfSupply)` → `intra_state | inter_state`. [BILLING-GST]
- [ ] T023 [test] Unit `resolve-place-of-supply.test.ts`: priority order honored; indeterminate when all
  sources null (INV-3); intra vs inter classification by state equality. [BILLING-GST]
- [ ] T024 [domain] `indianFinancialYear(date)` in
  `apps/api/src/modules/gst/domain/financial-year.ts` (month ≥ Apr → `YYYY-(YY+1)`, else `(YYYY-1)-YY`)
  and `formatInvoiceNumber(template, { prefix, fy, seq })` in
  `apps/api/src/modules/gst/domain/format-invoice-number.ts` (default `{PREFIX}/{FY}/{NNNNNN}`, seq
  zero-padded to 6); `gstinStateCode(gstin)` = first two chars. [BILLING-GST]
- [ ] T025 [test] Unit `financial-year.test.ts` + `format-invoice-number.test.ts`: 1-Apr and 31-Mar FY
  boundaries (INV-5); `INV`/`2026-27`/`123` → `INV/2026-27/000123`. [BILLING-GST]
- [ ] T026 [domain] Ports + typed errors in `apps/api/src/modules/gst/domain/`:
  `SellerTaxProfileRepository`, `ProductTaxRuleRepository`, `GstTaxInvoiceRepository`,
  `GstCreditNoteRepository`, `InvoiceNumberAllocatorPort` (`allocate(tenantId, docType, fy, tx)`),
  `ObjectStoragePort` (reused signature), `AuditRecordPort`; errors `GstForbiddenError` (403),
  `GstInvalidStateError` (409), `PlaceOfSupplyUnknownError` (422), `GstNotFoundError` (404). [BILLING-GST]
- [ ] T027 [test] Unit test asserting each typed error carries its machine-readable code + HTTP status
  (`gst-errors.test.ts`). [BILLING-GST]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `GstConfigService` in `apps/api/src/modules/gst/application/gst-config.service.ts`:
  `setSellerProfile` / `getSellerProfile` / `setProductTaxRule` / `getProductTaxRule` — admin-gated via
  `PolicyService.canManageMembers` (else `GstForbiddenError`), upsert on `(tenantId)` /
  `(tenantId, courseId)`, defaults applied on read; Clock + IdGenerator injected. [BILLING-GST]
- [ ] T031 [test] Use-case test `gst-config.service.test.ts`: admin upsert round-trips; non-admin write
  refused (INV — admin-only, SC-009); default rate/SAC/price-mode returned when unset. [BILLING-GST]
- [ ] T032 [app] `GstBuyerDetailsService.setBuyerDetails` in
  `apps/api/src/modules/gst/application/gst-buyer-details.service.ts`: self-scoped (invoice
  `subscriberId` or admin, else `GstForbiddenError`), validates the 029 invoice exists in-tenant (else
  `GstNotFoundError`), blocks once a tax invoice is finalized (`GstInvalidStateError`, FR-019). [BILLING-GST]
- [ ] T033 [test] Use-case test `gst-buyer-details.service.test.ts`: buyer sets own GSTIN/state; foreign
  buyer refused; post-finalization edit rejected (INV-7). [BILLING-GST]
- [ ] T034 [app] `GstFinalizationService.finalizeFromPaidInvoice` in
  `apps/api/src/modules/gst/application/gst-finalization.service.ts`: resolve seller profile + product
  rule → `resolvePlaceOfSupply` (fail-closed → `PlaceOfSupplyUnknownError`, allocate NO number) →
  `computeGst` → allocate number in the caller's `$transaction` → persist `GstTaxInvoice` + one
  `GstTaxInvoiceLine` (snapshot rate/HSN/seller blocks; `grandTotalCents = BillingInvoice.amountCents`) →
  audit `gst.invoice.finalized` → append `TaxInvoiceFinalized`. Unregistered/exempt seller → `docType =
  bill_of_supply`, zero tax, `BOS` series (INV-9). [BILLING-GST]
- [ ] T035 [test] Use-case test `gst-finalization.service.test.ts`: registered seller → tax invoice with
  split + number + audit + event; indeterminate POS → blocked, no number allocated (INV-3); inclusive
  grand total unchanged (INV-2); unregistered seller → Bill of Supply, zero tax (INV-9). [BILLING-GST]
- [ ] T036 [app] `GstCreditNoteService.issueFromRefund` in
  `apps/api/src/modules/gst/application/gst-credit-note.service.ts`: load the original `GstTaxInvoice` by
  `(tenantId, billingInvoiceId)` → reverse the same split → allocate a `CRN` number in-tx → persist
  `GstCreditNote` → audit `gst.credit_note.issued` → append `CreditNoteIssued` (INV-8). [BILLING-GST]
- [ ] T037 [test] Use-case test `gst-credit-note.service.test.ts`: refund → exactly one credit note
  referencing the original invoice with the reversed split + own CRN number + event (INV-8, SC-005). [BILLING-GST]
- [ ] T038 [app] `GstQueryService` in `apps/api/src/modules/gst/application/gst-query.service.ts`:
  `listInvoices(principal, { type, page, pageSize })` (buyer self-scoped, admin org-scoped, paginated),
  `getInvoice` (`TaxInvoiceView`, INR-formatted via 007 `formatCurrency`), `getDocumentStatus` (invoice +
  credit note → `DocumentStatusView`: `ready` with signed url / `pending` / `failed`). [BILLING-GST]
- [ ] T039 [test] Use-case test `gst-query.service.test.ts`: list paginates + self-scopes; full view
  carries all FR-012 fields; pending document returns `pending` not an error (SC-006); cross-tenant read
  refused (INV-10). [BILLING-GST]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] Prisma repositories in `apps/api/src/modules/gst/infrastructure/`:
  `PrismaSellerTaxProfileRepository`, `PrismaProductTaxRuleRepository`, `PrismaGstTaxInvoiceRepository`
  (create invoice + line in one `$transaction` + `appendToOutbox('TaxInvoiceFinalized', …)`; swallow
  P2002 on `(tenantId, billingInvoiceId)` → idempotent no-op), `PrismaGstCreditNoteRepository` (create +
  `appendToOutbox('CreditNoteIssued', …)`; P2002 no-op) — every query filtered by `tenantId`. [BILLING-GST]
- [ ] T041 [test] Integration `gst.integration.test.ts` against local Postgres: profile/rule persisted +
  read with defaults; invoice + line persisted once, `TaxInvoiceFinalized` emitted on first write only;
  cross-tenant read isolated (INV-10). [BILLING-GST]
- [ ] T042 [infra] `PrismaInvoiceNumberAllocator` in
  `apps/api/src/modules/gst/infrastructure/prisma-invoice-number-allocator.ts`: inside the caller's
  `$transaction`, upsert+row-lock the `invoice_number_series` row for `(tenantId, docType, fy)` and run
  raw `UPDATE invoice_number_series SET next_value = next_value + 1 … RETURNING next_value` (the only
  raw-SQL touch) so a rolled-back finalization consumes no number (INV-3/4/5). [BILLING-GST]
- [ ] T043 [test] Integration `invoice-number-allocator.integration.test.ts`: concurrent finalizations
  yield gap-free contiguous numbers with no duplicates (INV-4, SC-004); a new FY resets to 1 (INV-5); a
  rolled-back tx leaves `next_value` unchanged (INV-3). [BILLING-GST]
- [ ] T044 [infra] Subscribers in `apps/api/src/modules/gst/infrastructure/`: register
  `BillingInvoicePaid` → `GstFinalizationService.finalizeFromPaidInvoice` and `BillingPaymentRefunded` →
  `GstCreditNoteService.issueFromRefund` on the 003 `EventBusPort`, each wrapped in `runOnce(eventId,
  'gst.finalize-invoice' | 'gst.credit-note', …)` for effectively-once delivery (INV-6, FR-014). [BILLING-GST]
- [ ] T045 [test] Integration: re-delivering `BillingInvoicePaid` / `BillingPaymentRefunded` produces no
  duplicate invoice, number, or credit note (`gst.integration.test.ts`, INV-6/SC-006). [BILLING-GST]
- [ ] T046 [infra] In 029 `BillingService` (`apps/api/src/modules/billing/...`): add
  `appendToOutbox('BillingInvoicePaid', { billingInvoiceId, tenantId, subscriberId, amountCents, currency,
  courseId })` inside the existing settlement `$transaction` of `pay`, and add a minimal `refund` emitting
  `appendToOutbox('BillingPaymentRefunded', { billingInvoiceId, tenantId, amountCents })` — code-only, no
  schema change to `billing_invoice`. [BILLING-GST]
- [ ] T047 [test] Integration: `BillingService.pay` emits `BillingInvoicePaid` and `refund` emits
  `BillingPaymentRefunded` to the outbox (`billing.integration.test.ts` addition). [BILLING-GST]

## Phase 6 — Presentation
- [ ] T050 [api] `GstController` (`@Controller({ path: 'gst', version: '1' })`, `JwtAuthGuard`, OpenAPI tag
  `gst`) in `apps/api/src/modules/gst/presentation/gst.controller.ts`: `PUT/GET seller-profile`,
  `PUT/GET products/:courseId/tax-rule`, `PUT invoices/:billingInvoiceId/buyer-details`,
  `GET invoices?type&page&pageSize`, `GET invoices/:invoiceId`, `GET invoices/:invoiceId/document`,
  `GET credit-notes/:creditNoteId/document` (200 ready / 202 preparing, never an error while rendering);
  DTOs `SetSellerProfileDto` (GSTIN regex), `SetProductTaxRuleDto`, `SetBuyerDetailsDto` validated by
  `ValidationPipe`; principal supplies `tenantId`/buyer; typed errors map 403/409/422/404. [BILLING-GST]
- [ ] T051 [test] Contract coverage via the shared OpenAPI emit + integration tests driving the services
  the controller delegates to (config upsert, buyer-details, list/read, document status). [BILLING-GST]

## Phase 7 — Worker (async document render)
- [ ] T060 [infra] `GstDocumentRenderer` in `apps/worker/src/.../gst-document-renderer.ts`: subscribe to
  `TaxInvoiceFinalized` and `CreditNoteIssued` on the 003 `EventBusPort`, wrapped in `runOnce(eventId,
  'gst.render-invoice' | 'gst.render-credit-note', …)`; render the `TaxInvoiceView` to PDF bytes (pluggable
  renderer), store via the 013 `ObjectStoragePort`, set `documentStatus='ready'` + `documentKey`
  idempotently; on permanent failure set `documentStatus='failed'` (DLQ). [BILLING-GST]
- [ ] T061 [test] Integration `gst-document-renderer.integration.test.ts`: finalized invoice → document
  moves `pending → ready` with a stored key; re-delivery renders/stores once (SC-006); render failure →
  `failed`. [BILLING-GST]

## Phase 8 — Wire & cross-module
- [ ] T070 [wire] `GstModule` in `apps/api/src/modules/gst/gst.module.ts`: imports `AuthModule` (008
  `PolicyService`), `BillingModule` (029), the 003 jobs/outbox + 025 audit + 013 object-storage providers;
  binds `gst.tokens.ts` to the Prisma repos / allocator / `ObjectStoragePort` / `AuditRecordPort` /
  `PolicyService`; provides `GstConfigService` / `GstBuyerDetailsService` / `GstFinalizationService` /
  `GstCreditNoteService` / `GstQueryService`; registers the `BillingInvoicePaid` / `BillingPaymentRefunded`
  subscribers; register the worker `GstDocumentRenderer` in the worker bootstrap. [BILLING-GST]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 SPLIT-SUM: for any taxed line `cgst + sgst === tax` (intra, `sgst = tax − cgst` exact for odd
  tax) and equals the `igst` an inter-state line would charge (`compute-gst.test.ts`, SC-002).
- [ ] INV-2 NO-REPRICE: `GstTaxInvoice.grandTotalCents === BillingInvoice.amountCents` for an inclusive
  price — adding tax never changes the buyer's total (SC-003).
- [ ] INV-3 FAIL-CLOSED POS: finalization with an indeterminate place-of-supply is blocked
  (`PlaceOfSupplyUnknownError`) and allocates NO invoice number.
- [ ] INV-4 GAP-FREE NUMBERING: numbers within `(tenant, docType, FY)` are contiguous from 1 with no gaps
  or duplicates, even under concurrent finalization (row-locked counter + `(tenantId, number)` unique, SC-004).
- [ ] INV-5 FY-RESET: a new Indian financial year starts a fresh series at 1.
- [ ] INV-6 ONE-INVOICE-PER-SETTLEMENT: at most one `GstTaxInvoice` per `(tenantId, billingInvoiceId)` and
  one credit note per refund; `runOnce` + the unique constraint make a re-delivered event a no-op (SC-006).
- [ ] INV-7 ISSUED-IMMUTABLE: once finalized, tax amounts, number, and date never change — only
  `documentStatus`/`documentKey` mutate (SC-008).
- [ ] INV-8 CREDIT-NOTE-REVERSES: a credit note reverses the same split as its referenced tax invoice and
  carries its own sequential number (SC-005).
- [ ] INV-9 BILL-OF-SUPPLY-NO-TAX: an unregistered/exempt seller's document has zero tax, no split, and a
  `Bill of Supply` heading.
- [ ] INV-10 TENANT-ISOLATION: every read/write filters by `tenantId`; no cross-org read/number/document
  (SC-007).
