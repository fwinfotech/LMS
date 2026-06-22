# Contract: Invoices — list & download (US4; FR-022…FR-024)

Conventions: [README.md](./README.md). Invoices are **immutable records** of a billing
event (append-only trigger), org-scoped, **read-gated** to Owner/finance-capable with
the Auditor able to read but not change. There is **no** mutate/delete route.

---

## GET /orgs/:orgId/billing/invoices

Permission `billing:read` (Owner, Admin, Auditor). Lists the org's invoices, newest
first, with bounded paging.

**Query**: `?limit=20&cursor=<opaque>` (optional).

**200**
```json
{
  "items": [
    {
      "id": "…",
      "invoiceNumber": "INV-2026-000123",
      "status": "ISSUED",
      "periodStart": "2026-06-01T00:00:00.000Z",
      "periodEnd": "2026-06-30T23:59:59.999Z",
      "currency": "INR",
      "subtotalMinor": 499500,
      "taxRatePercent": 18,
      "taxAmountMinor": 89910,
      "totalMinor": 589410,
      "gstin": null,
      "placeOfSupply": null,
      "issuedAt": "2026-06-01T00:05:00.000Z"
    }
  ],
  "nextCursor": null
}
```
- All amounts are integer **minor units (paise)**. The SPA formats with
  `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`.
- `taxRatePercent`/`taxAmountMinor` note the **India GST** fields (a documented
  simplification — a flat `GST_RATE_PERCENT`; FR-022).

**Errors**: `401`, `403 PERMISSION_DENIED` (incl. Host/Assistant/Participant, recorded),
`404 NOT_FOUND` (foreign org).

---

## GET /orgs/:orgId/billing/invoices/:invoiceId

Permission `billing:read` (Owner, Admin, Auditor). Returns the full invoice document
(line items + totals + GST fields) for the org's finance records — the **download**.

**200**
```json
{
  "id": "…",
  "invoiceNumber": "INV-2026-000123",
  "status": "ISSUED",
  "periodStart": "2026-06-01T00:00:00.000Z",
  "periodEnd": "2026-06-30T23:59:59.999Z",
  "currency": "INR",
  "lineItems": [
    { "description": "Therapy Pro — 5 seats (Jun 2026)", "quantity": 5,
      "unitPriceMinor": 99900, "amountMinor": 499500 }
  ],
  "subtotalMinor": 499500,
  "taxRatePercent": 18,
  "taxAmountMinor": 89910,
  "totalMinor": 589410,
  "gstin": null,
  "placeOfSupply": null,
  "issuedAt": "2026-06-01T00:05:00.000Z"
}
```
- The document is self-describing (snapshot labels on line items) so it is correct even
  after the catalog later changes.
- A rendered PDF is a later presentation slice; the fields required to produce one
  (numbers, period, GST) are all present (FR-022).

**Immutability** (FR-023, SC-008): a past invoice is **unchanged** when the plan/seats
later change — the append-only trigger blocks any UPDATE/DELETE; a later change yields a
**new** invoice. A test asserts a past invoice is byte-stable across a plan change.

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org / unknown
invoice / another org's invoice — indistinguishable, tenant isolation).
