# Implementation Plan: GST-Compliant Invoicing (024)

**Branch**: `024-gst-invoicing` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

## Summary

Extend the **shipped** feature-015 `BillingModule` (`apps/api/src/billing`) in place — no new module, no new dependency edge, no cycle (the module already imports Rbac/Auth/Audit and owns the `Invoice` surface). The single invoice write seam is `InvoiceIssuer.issueInvoice(tx, params)` (`invoice-issuer.service.ts:23`), called from three already-transactional callers (`billing-trial.sweeper.ts:131`, `:199`; `webhooks.service.ts:227`). This feature changes **what** that one method writes — GST split + gap-free number + an `invoice.issued` audit event — plus adds credit notes, a per-org GST profile, and an e-invoicing/IRN port.

## Constitution Check

- **Article VI (least privilege / SoD)** — writes gated to Owner `billing:manage` (privileged + MFA); reads `billing:read` (Owner/Admin/Auditor). No new permission; reuse `packages/shared/src/rbac.ts:45,86`.
- **Article VII (tenant isolation)** — every new row carries `organizationId`; reads via request-scoped `TenantPrismaService`; the non-request-scoped issuer/calculator take an explicit `organizationId` + the caller's `tx`.
- **Article X (server-authoritative scheduling)** — issuance still rides the existing `BillingTrialSweeper` (gated `BILLING_TRIAL_SWEEP_ENABLED`, invoked directly in tests) + the webhook path; gap-free sequencing is transactional, not scheduled. No new sweeper.
- **Article XII (idempotency)** — `InvoiceSequence` `@@unique(org,series,FY)` + P2002 catch; one `InvoiceIrn` per invoice (`@@unique invoiceId`); credit-note issuance keyed by its own sequence.
- **Article XIV (tamper-evident audit, append-only)** — new `BILLING_ACTIONS` (`invoice.issued`, `creditnote.issued`, `invoice.einvoice_generated`, `billing.gst_profile_set`) through the unchanged `AuditRecorder.record(event, tx)`; CreditNote/InvoiceIrn append-only via DB triggers mirroring `append_only.sql:243`.
- **Article XVII (boundary validation)** — GST profile + credit-note DTOs class-validator-validated (GSTIN regex, 2-digit state code).
- **No `any`, no `console.*`, ESM `.js` imports, explicit `@ApiProperty type:`** — enforced.

## Architecture

- **Data** — extend `Invoice` + `InvoiceLineItem` with additive CGST/SGST/IGST + isInterState + state-code snapshot + financialYear columns (nullable/defaulted → no backfill). New tables: `BillingGstProfile` (per-org config, mutable), `InvoiceSequence` (transactional gap-free counter), `CreditNote` + `CreditNoteLineItem` (append-only), `InvoiceIrn` (append-only, one per invoice). All trigger-backed tables `@@map` snake_case.
- **Tax** — `InvoiceTaxCalculator` (pure, Injectable, no scope): `isInterState = supplierState !== placeOfSupplyState`; intra → CGST=SGST=rate/2, inter → IGST=rate; round per line, invoice tax = sum of line tax.
- **Numbering** — `GstInvoicingService.nextSeriesNumber(tx, org, series, FY)`: `SELECT … FOR UPDATE` on `InvoiceSequence`, create-on-first-use (P2002 idempotent), `lastNumber++`, format `INV/FY2026-27/000001`. FY from a tested `toFinancialYear(date)` (Asia/Kolkata, Apr–Mar) — replaces the UTC-year bug at `invoice-issuer.service.ts:127`.
- **Credit notes** — `GstInvoicingService.issueCreditNote(tx, …)` against an immutable invoice; own `CRN` series; mirrors source split.
- **E-invoicing** — `EInvoicePort` + `EINVOICE_PORT` Symbol + deterministic `MockEInvoiceAdapter` (HMAC over canonical invoice fields; no network) — exact `MockRazorpayAdapter` precedent (`payment-processor.port.ts:73`). Stamps a separate `InvoiceIrn` row (never mutates the invoice).
- **Wiring** — all providers/controllers register inside `BillingModule`; `{ provide: EINVOICE_PORT, useExisting: MockEInvoiceAdapter }`.

## Request-scope & cycle analysis

- `InvoiceIssuer`, `GstInvoicingService`, `InvoiceTaxCalculator`, `MockEInvoiceAdapter` are **singletons** — they must NOT inject the REQUEST-scoped `TenantPrismaService`; they take the caller's `tx` + explicit `organizationId`. Only `GstProfileService` and the credit-note/profile **read** controllers use `TenantPrismaService`.
- No new module import → no cycle. The issuer is mutated in place; its callers (sweeper/webhook) are untouched.

## Test Strategy

Invariant tests (loudly named): `billing-gst-tax-split.spec.ts` (TAX-TOTALS-RECONCILE), `billing-invoice-sequence.spec.ts` (SEQUENTIAL-NO-GAPS), `billing-invoice-immutable.spec.ts` (INVOICE-IMMUTABLE), `billing-credit-notes.spec.ts` + `billing-einvoice.spec.ts` (TENANT-ISOLATED + idempotent + audited), plus the `billing-audit-completeness.spec.ts` extension. Each test seeds a fresh org (`createOrgWithOwner`), seeds a GST profile + subscription, issues via the real `InvoiceIssuer.issueInvoice` in a tx. The pure calculator is unit-tested in isolation.

## Gate

`pnpm --filter @repo/database migrate:dev -- --name 024_gst_invoicing` (append the 3 trigger blocks to the migration tail + `migrations-extra/append_only.sql`); `pnpm --filter @repo/api openapi:emit`; `pnpm --filter @repo/api-client generate`; then `pnpm -r typecheck && lint && test && build`.