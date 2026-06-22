# Contracts — GST-Compliant Invoicing (024)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). The frontends consume **`@repo/api-client` only** (Article XIX). **This README is the human-readable per-feature excerpt; the machine-readable contract is the emitted `apps/api/openapi.json` / `packages/api-client/src/schema.ts`.**

All routes live in the feature-015 `BillingModule` and are tagged `billing`. There is **no client route to issue an invoice** — invoices are issued server-side through `InvoiceIssuer.issueInvoice` (the sweeper/webhook seam). The owned 024 surfaces are the GST profile, credit notes, the e-invoice/IRN, plus the GST-extended invoice reads.

## Surfaces

| Route group | Surface |
| --- | --- |
| `/orgs/{orgId}/billing/gst-profile` | Get / set the per-org GST profile (supplier identity + place of supply) |
| `/orgs/{orgId}/billing/invoices` + `…/{invoiceId}` | Read invoices with the GST split (list / document) — feature-015 routes, GST-extended views |
| `/orgs/{orgId}/billing/invoices/{invoiceId}/credit-notes` + `/orgs/{orgId}/billing/credit-notes` | Issue a credit note; list / read credit notes |
| `/orgs/{orgId}/billing/invoices/{invoiceId}/einvoice` | Generate / read the e-invoice IRN (mock, idempotent) |

## Conventions

- **Base path:** org-scoped under `/orgs/{orgId}/billing/…` with `@OrgScoped()` + `@RequirePermission(…)`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → **404 NOT_FOUND** (indistinguishable from nonexistent — Article VII). Tenant-owned reads/writes go through `TenantPrismaService`.
- **Auth:** human Bearer session token (001). Missing/invalid → **401 INVALID_TOKEN**.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **400 VALIDATION_FAILED**.
- **Idempotency (Article XII):** numbering is gap-free via the transactional `InvoiceSequence`; IRN generation is idempotent (`InvoiceIrn.invoiceId @unique` + P2002-catch — re-POST returns the same row).
- **Append-only (Article XIV):** issued `Invoice` / `CreditNote` / `InvoiceIrn` are byte-stable (DB triggers). There is **no mutate/delete route** for a credit note or an IRN; a correction is a new credit note.
- **Audit (Article XIV):** every write emits a `BILLING_ACTIONS` event through the 009 `AuditRecorder` **in the same transaction** as the state change — no unaudited path, no secret/card data in the record.
- **Money:** integer minor units (paise). `currency` defaults to `INR`.

## Permissions used (reused — NO new permission)

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `billing:read` | Owner, Admin, Auditor | No (Auditor read-only invariant — never in `MUTATING_PERMISSIONS`) | No |
| `billing:manage` | **Owner only** | Yes | Yes (MFA-gated) |

---

## Endpoints

### GST profile

#### `GET /orgs/{orgId}/billing/gst-profile` — `billing:read`
Returns `GstProfileViewDto | null`.
`GstProfileViewDto`: `{ supplierLegalName, supplierGstin, supplierStateCode, customerGstin: string|null, placeOfSupplyStateCode, updatedAt: string|null }`.

#### `PUT /orgs/{orgId}/billing/gst-profile` — `billing:manage` (Owner, MFA)
Request `SetGstProfileDto`:
| Field | Type | Validation |
| --- | --- | --- |
| `supplierLegalName` | string | required, ≤ 200 |
| `supplierGstin` | string | required, 15-char GSTIN regex |
| `supplierStateCode` | string | required, 2-digit `^[0-9]{2}$` |
| `customerGstin` | string? | optional, GSTIN regex |
| `placeOfSupplyStateCode` | string | required, 2-digit `^[0-9]{2}$` |

Response `GstProfileViewDto` (upsert). Audits `billing.gst_profile_set`.
Errors: **400 VALIDATION_FAILED** (bad GSTIN/state code), **403 PERMISSION_DENIED**, **404 NOT_FOUND** (foreign org).

### Invoices (feature-015 routes, GST-extended views)

#### `GET /orgs/{orgId}/billing/invoices` — `billing:read`
Cursor-paged list (`limit`, `cursor`), newest first. Items are `InvoiceSummaryDto`.

#### `GET /orgs/{orgId}/billing/invoices/{invoiceId}` — `billing:read`
Returns `InvoiceDocumentDto` (= `InvoiceSummaryDto` + `lineItems`). Foreign/unknown → **404 NOT_FOUND**.
`InvoiceSummaryDto` includes the GST fields surfaced by the read service: `invoiceNumber, status, currency, subtotalMinor, taxRatePercent, taxAmountMinor, totalMinor, gstin, placeOfSupply, isInterState, cgstMinor, sgstMinor, igstMinor, supplierGstin, supplierStateCode, placeOfSupplyStateCode, financialYear, issuedAt`. Each line item carries `taxRatePercent, cgstMinor, sgstMinor, igstMinor` (round-per-line).

### Credit notes

#### `POST /orgs/{orgId}/billing/invoices/{invoiceId}/credit-notes` — `billing:manage` (Owner, MFA)
Request `IssueCreditNoteDto`:
| Field | Type | Validation |
| --- | --- | --- |
| `reason` | string? | optional, ≤ 500 |
| `lines` | `CreditNoteLineDto[]` | required, 1–200 items |
| `lines[].description` | string | required, ≤ 300 |
| `lines[].quantity` | int | 1 … 1_000_000 |
| `lines[].unitPriceMinor` | int | 0 … 1_000_000_000 (minor units) |

Response `CreditNoteDocumentDto` (`creditNoteNumber` `CRN/FY…/000001`, mirrored `cgst/sgst/igst/taxAmount/total`, `lineItems`). Audits `creditnote.issued`. The source invoice is never mutated.
Errors: **422 CREDIT_NOTE_NO_LINES** (empty lines — also caught by DTO `ArrayMinSize(1)` ⇒ 400), **404 NOT_FOUND** (foreign/unknown invoice — TENANT-ISOLATED), **403 PERMISSION_DENIED**.

#### `GET /orgs/{orgId}/billing/credit-notes` — `billing:read`
Cursor-paged `CreditNoteListDto { items: CreditNoteSummaryDto[], nextCursor: string|null }`, newest first.

#### `GET /orgs/{orgId}/billing/credit-notes/{creditNoteId}` — `billing:read`
Returns `CreditNoteDocumentDto`. Foreign/unknown → **404 NOT_FOUND**.

### E-invoice / IRN

#### `POST /orgs/{orgId}/billing/invoices/{invoiceId}/einvoice` — `billing:manage` (Owner, MFA)
No body. Generates (or returns the existing) IRN via the deterministic `MockEInvoiceAdapter`. Idempotent — a re-POST returns the same single `invoice_irn` row.
Response `InvoiceIrnDto`: `{ invoiceId, irn (64 hex), ackNumber, ackDate, signedQrPayload, status }`. Audits `invoice.einvoice_generated` (first generation only).
Errors: **422 EINVOICE_DISABLED** (`EINVOICE_ENABLED=false`), **404 NOT_FOUND** (foreign/unknown invoice — TENANT-ISOLATED), **403 PERMISSION_DENIED**.

#### `GET /orgs/{orgId}/billing/invoices/{invoiceId}/einvoice` — `billing:read`
Returns `InvoiceIrnDto`. Foreign invoice or no IRN yet → **404 NOT_FOUND**.

---

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `CREDIT_NOTE_NO_LINES` | 422 | A credit note was issued with no lines |
| `EINVOICE_DISABLED` | 422 | IRN generation attempted while `EINVOICE_ENABLED=false` |
| `VALIDATION_FAILED` | 400 | Bad body/param (e.g. malformed GSTIN or state code) |
| `PERMISSION_DENIED` | 403 | A non-Owner attempted a `billing:manage` write |
| `NOT_FOUND` | 404 | Foreign/unknown org or invoice/credit-note/IRN (TENANT-ISOLATED) |
| `INVALID_TOKEN` | 401 | Missing/invalid session token |

(`MFA_ENROLLMENT_REQUIRED` / MFA gate applies to the privileged `billing:manage` writes via the standard guard.)
