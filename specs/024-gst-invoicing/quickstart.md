# Quickstart: GST-Compliant Invoicing (024)

How to exercise feature 024 locally against the **real** endpoints. E-invoicing is **mock/no-live**: the `MockEInvoiceAdapter` computes a deterministic IRN with no network call. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); it does not duplicate field lists or implementation bodies.

All owned admin surfaces are org-scoped under `/orgs/{orgId}/billing/…`, gated `billing:read` (Owner / Admin / Auditor) or `billing:manage` (**Owner-only**, MFA-gated). A foreign org id → **404 NOT_FOUND**. Amounts are integer minor units (paise).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see `memory/local-db-setup.md`).
- `pnpm install` (regenerates the Prisma client via `postinstall`).
- `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 024_gst_invoicing
```
Adds the GST columns to `Invoice`/`InvoiceLineItem`, the five new models (`billing_gst_profile`, `invoice_sequence`, `credit_note`, `credit_note_line_item`, `invoice_irn`), the moved `@@unique([organizationId, invoiceNumber])`, and the three append-only trigger blocks (`credit_note`, `credit_note_line_item`, `invoice_irn`) — mirrored in [`migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql) (lines 364–400). `invoice_sequence` + `billing_gst_profile` are intentionally trigger-free (mutable).

## 2. Env (mock/no-live defaults)

```
GST_RATE_PERCENT=18          # the flat/whole GST rate (intra → 9 + 9, inter → 18)
BILLING_CURRENCY=INR
EINVOICE_PROVIDER=mock       # only 'mock' (deterministic, network-free)
EINVOICE_ENABLED=true        # the IRN POST 422s (EINVOICE_DISABLED) when false
```

## 3. Set the per-org GST profile (US — supplier identity + place of supply)

`PUT /orgs/{orgId}/billing/gst-profile` — **`billing:manage`** (Owner, MFA). Body (`SetGstProfileDto`):

```json
{
  "supplierLegalName": "Acme Therapy LLP",
  "supplierGstin": "27AAACA1234A1Z5",
  "supplierStateCode": "27",
  "customerGstin": "29AAACA1234A1Z5",
  "placeOfSupplyStateCode": "29"
}
```
Returns `GstProfileViewDto` and audits `billing.gst_profile_set` in-tx. `GET` (same path, `billing:read`) returns the profile or `null`. The GSTIN must match the 15-char regex and state codes must be 2 digits, else **400 VALIDATION_FAILED**.

> The profile is **mutable** (re-PUT upserts). Its values are **snapshotted onto each invoice at issue** — the invoice copy is immutable.

## 4. Issue an invoice and verify the tax split (SC-001/SC-002 — TAX-TOTALS-RECONCILE)

Invoices are issued server-side through the single seam `InvoiceIssuer.issueInvoice` (driven by the `BillingTrialSweeper` convert/rollover or the webhook `PAYMENT_SUCCEEDED` path) — there is **no client POST-an-invoice route**. After an issue:

- `GET /orgs/{orgId}/billing/invoices` (`billing:read`) — list, newest first, cursor-paged.
- `GET /orgs/{orgId}/billing/invoices/{invoiceId}` (`billing:read`) — the document with `lineItems` + the GST split.

With the profile above (supplier `27` ≠ place `29`) the invoice is **inter-state**: `igstMinor == taxAmountMinor`, `cgstMinor == sgstMinor == 0`. Set `placeOfSupplyStateCode` = `27` (intra-state) and a fresh invoice has `cgstMinor + sgstMinor == taxAmountMinor`, `igstMinor == 0`. The per-line `cgst/sgst/igst` sum **exactly** to the invoice totals (round-then-sum). With **no** profile, the invoice falls back to the flat tax (zero CGST/SGST/IGST, `isInterState=false`).

The number is gap-free per `(org, FY)`: `INV/FY2026-27/000001`, `000002`, … Two different orgs each start at `000001` (independent series).

## 5. Issue a credit note against an immutable invoice (SC-004 — INVOICE-IMMUTABLE)

`POST /orgs/{orgId}/billing/invoices/{invoiceId}/credit-notes` — **`billing:manage`** (Owner, MFA). Body (`IssueCreditNoteDto`):

```json
{
  "reason": "Service cancelled mid-period",
  "lines": [
    { "description": "Refund — March base fee", "quantity": 1, "unitPriceMinor": 99900 }
  ]
}
```
Returns `CreditNoteDocumentDto` (number `CRN/FY2026-27/000001`, mirrored split, `lineItems`) and audits `creditnote.issued` in-tx. The source invoice is **never** mutated. The `CRN` series is independent of the `INV` series for the same org/FY.

- `GET /orgs/{orgId}/billing/credit-notes` (`billing:read`) — list, cursor-paged.
- `GET /orgs/{orgId}/billing/credit-notes/{creditNoteId}` (`billing:read`) — the document.

There is **no** route to mutate or delete a credit note (append-only).

## 6. Generate the e-invoice IRN (SC-005 — idempotent, deterministic, mock)

`POST /orgs/{orgId}/billing/invoices/{invoiceId}/einvoice` — **`billing:manage`** (Owner, MFA). No body. Returns `InvoiceIrnDto` (`irn` = 64 hex chars, `ackNumber`, `ackDate`, `signedQrPayload`, `status: "GENERATED"`) and audits `invoice.einvoice_generated` (first generation only).

- Re-POST → the **same** IRN, **one** `invoice_irn` row, **no** second audit event (idempotent).
- `GET /orgs/{orgId}/billing/invoices/{invoiceId}/einvoice` (`billing:read`) — the stamped IRN; **404 NOT_FOUND** if none generated yet.
- If `EINVOICE_ENABLED=false`, the POST → **422 EINVOICE_DISABLED**.

## 7. Key guard / negative cases

| Attempt | Result |
| --- | --- |
| Another org credits / reads / IRNs this org's invoice | **404 NOT_FOUND** (TENANT-ISOLATED, SC-006) |
| `POST` credit note with `lines: []` | **422 CREDIT_NOTE_NO_LINES** |
| `PUT` GST profile with a malformed GSTIN / 3-digit state code | **400 VALIDATION_FAILED** |
| A non-Owner (`billing:read` only) hits any `POST`/`PUT` write | **403 PERMISSION_DENIED** (recorded) |
| A raw DB `UPDATE`/`DELETE` on an issued `Invoice` / `CreditNote` / `InvoiceIrn` | refused by the append-only trigger (SC-004) |

## 8. Run the targeted tests / gate

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/api test -- \
  billing-gst-tax-split billing-invoice-sequence billing-invoice-immutable \
  billing-credit-notes billing-einvoice billing-audit-completeness billing-tenant-isolation
```
Then regenerate the contract + client and run the full chain:
```bash
pnpm --filter @repo/api-client generate
pnpm gate
```
