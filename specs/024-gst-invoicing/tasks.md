# Tasks: GST-Compliant Invoicing (024)

## Layer 0 — schema & migration
- [ ] T001 Extend `Invoice` + `InvoiceLineItem` in `schema.prisma` with additive CGST/SGST/IGST + isInterState + supplier/place-of-supply state-code snapshot + financialYear columns; add `creditNotes`/`irn` back-relations to `Invoice`.
- [ ] T002 Add models `BillingGstProfile`, `InvoiceSequence`, `CreditNote`, `CreditNoteLineItem`, `InvoiceIrn` (snake_case `@@map`); add the five back-relations to `Organization`.
- [ ] T003 `pnpm --filter @repo/database migrate:dev -- --name 024_gst_invoicing`; append `credit_note_append_only()`, `credit_note_line_item`, `invoice_irn_append_only()` trigger blocks (to_regclass DO-guards, mirroring `append_only.sql:243` + the 020 block at `:262`) to BOTH the migration.sql tail AND `migrations-extra/append_only.sql`.

## Layer 1 — pure logic
- [ ] T004 `invoice-tax-calculator.ts` — pure CGST/SGST/IGST split + isInterState; round-per-line, invoice tax = sum of line tax. Unit test in the same spec it backs.
- [ ] T005 `toFinancialYear(date)` helper (Asia/Kolkata, Apr–Mar) — replaces the UTC-year logic; unit-tested at the FY boundary.

## Layer 2 — services (non-request-scoped issue path)
- [ ] T006 `gst-invoicing.service.ts` — `nextSeriesNumber(tx, org, series, FY)` (FOR UPDATE on `InvoiceSequence`, P2002-idempotent create) + `issueCreditNote(tx, …)`.
- [ ] T007 `einvoice.port.ts` — `EInvoicePort` + `EINVOICE_PORT` Symbol + deterministic `MockEInvoiceAdapter` (HMAC, no network — Razorpay-mock precedent).
- [ ] T008 `invoice-events.ts` — typed builders `InvoiceEvents.issued/eInvoiceGenerated/creditNoteIssued/gstProfileSet` (PII-free).
- [ ] T009 Edit `invoice-issuer.service.ts` — inject calculator + `GstInvoicingService`; read the org `BillingGstProfile` in-tx, compute the split, write the new columns + snapshot + FY + per-line tax, number via `nextSeriesNumber`, emit `InvoiceEvents.issued(tx)`. Signature unchanged.

## Layer 3 — request-scoped reads/writes
- [ ] T010 `gst-profile.service.ts` (request-scoped, `TenantPrismaService`) + `gst-profile.controller.ts` (GET `billing:read`, PUT `billing:manage` → `billing.gst_profile_set`).
- [ ] T011 `credit-notes.controller.ts` (POST `billing:manage` → `creditnote.issued`; GET list/:id `billing:read`; 404 foreign invoice; no mutate/delete route).
- [ ] T012 `einvoice.controller.ts` (POST `billing:manage` idempotent → `invoice.einvoice_generated`; GET `billing:read`).
- [ ] T013 Extend `invoices.service.ts` + `billing-views.dto.ts` to surface the CGST/SGST/IGST/isInterState/state-code/FY + per-line tax (explicit `@ApiProperty type:`).
- [ ] T014 `dto/gst-invoicing.dto.ts` — GstProfile/CreditNote/EInvoice DTOs (class-validator GSTIN regex + 2-digit state code).

## Layer 4 — wiring & catalog
- [ ] T015 Add `'invoice.issued','creditnote.issued','invoice.einvoice_generated','billing.gst_profile_set'` to `BILLING_ACTIONS` in `packages/shared/src/audit.ts`.
- [ ] T016 `env.ts` — add `EINVOICE_PROVIDER` + `EINVOICE_ENABLED`; expose on `ApiEnv`.
- [ ] T017 `billing.module.ts` — register the 4 new providers + `{ provide: EINVOICE_PORT, useExisting: MockEInvoiceAdapter }` + the 3 controllers. No new module import.

## Layer 5 — tests & contracts
- [ ] T018 `billing-helpers.ts` — `seedGstProfile`, `putGstProfile`, `postCreditNote`, `getCreditNotes`, `postEInvoice`.
- [ ] T019 `billing-gst-tax-split.spec.ts` (TAX-TOTALS-RECONCILE — intra + inter).
- [ ] T020 `billing-invoice-sequence.spec.ts` (SEQUENTIAL-NO-GAPS — per org/FY, P2002 idempotency).
- [ ] T021 `billing-invoice-immutable.spec.ts` (INVOICE-IMMUTABLE — trigger refuses UPDATE/DELETE; credit note does not mutate source).
- [ ] T022 `billing-credit-notes.spec.ts` + `billing-einvoice.spec.ts` (TENANT-ISOLATED, idempotent IRN, audited).
- [ ] T023 Extend `billing-audit-completeness.spec.ts` for the 4 new actions.
- [ ] T024 `pnpm --filter @repo/api openapi:emit && pnpm --filter @repo/api-client generate`; run the full gate.

## Follow-ups (descoped — tracked, not dropped)
- [ ] F1 Generated PDF/printable invoice + credit-note document (render the stored fields + IRN/QR).
- [ ] F2 HSN/SAC per line, reverse-charge, export/SEZ/zero-rated, composition scheme.
- [ ] F3 Multi-currency.
- [ ] F4 GSTR-1/GSTR-3B export + reconciliation (with 018 analytics).
- [ ] F5 IRN cancellation within the 24h window (the `CANCELLED` status slot already exists).