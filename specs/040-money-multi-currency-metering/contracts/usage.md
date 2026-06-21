# Contract: Usage / COGS / Dunning reads (BillingUsageController; FR-005/FR-006)

Conventions: [README.md](./README.md). Three org-scoped, **read-only** server-authoritative
read-models under `/orgs/:orgId/billing/…`, all gated `billing:read` (Owner/Admin/Auditor). The
controller class is `BillingUsageController` (named to avoid the `analytics/usage.controller`
collision); the backing service is the request-scoped `BillingUsageService`, which reads THROUGH the
tenant client (a foreign org's rows are invisible → cross-org `:orgId` is **404**). There is **no**
mutate route — these surfaces never write.

---

## GET /orgs/:orgId/billing/usage

Permission `billing:read`. The org's metered usage, summed per `(meter, periodKey)` from the
append-only `MeteredUsage` facts (newest period first, then meter).

**200**
```json
{
  "items": [
    { "meter": "SFU_PARTICIPANT_MINUTES", "periodKey": "2026-06", "quantityMicro": "1200" },
    { "meter": "RECORDING_GB_STORED",     "periodKey": "2026-06", "quantityMicro": "5000000" }
  ]
}
```
- `meter` ∈ `{ SFU_PARTICIPANT_MINUTES, RECORDING_GB_STORED, AI_TRANSCRIPTION_TOKENS }`.
- `periodKey` is the UTC-month bucket `YYYY-MM`.
- `quantityMicro` is the summed micro-unit count as a **decimal string** (it is a `BigInt`):
  whole minutes / GB × 1e6 / whole tokens.

**Errors**: `401`, `403 PERMISSION_DENIED` (incl. Host/Assistant/Participant), `404 NOT_FOUND`
(foreign org).

---

## GET /orgs/:orgId/billing/cogs

Permission `billing:read`. The org's cost-of-goods-sold read-model — the derived `CogsDailyFact`
rows (facts only; the read NEVER hits the hot source tables, FR-005), newest day first.

**200**
```json
{
  "currency": "INR",
  "items": [
    { "bucketDate": "2026-06-01", "meter": "RECORDING_GB_STORED", "quantityMicro": "5000000", "costMinor": 1000 }
  ],
  "totalCostMinor": 1000
}
```
- `currency` is the platform billing currency (env `BILLING_CURRENCY`).
- `bucketDate` is the UTC day (period first-of-month).
- `costMinor` = `round(quantityMicro × CostRate.unitCostMicro / 1e12)`, integer minor units.
- `totalCostMinor` = the sum of `costMinor` across the returned rows.
- **Content-free invariant (FR-005, SC):** each item carries EXACTLY
  `{ bucketDate, costMinor, meter, quantityMicro }` — no PII / free-text. (Asserted by the
  COGS-CONTENT-FREE block: the serialized response contains no `@` and no `token`.)

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## GET /orgs/:orgId/billing/dunning

Permission `billing:read`. The org's failed-payment dunning schedules (newest open first), the
server-authoritative `DunningSchedule` rows.

**200**
```json
{
  "items": [
    {
      "id": "…",
      "status": "RETRYING",
      "attempt": 1,
      "maxAttempts": 4,
      "nextAttemptAt": "2026-06-22T00:00:00.000Z",
      "openedAt": "2026-06-21T00:00:00.000Z",
      "resolvedAt": null
    }
  ]
}
```
- `status` ∈ `{ RETRYING, RECOVERED, EXHAUSTED }`.
- `attempt` = attempts spent so far (0 = opened, no retry applied yet); `maxAttempts` = the ceiling
  snapshot at open (`DUNNING_MAX_ATTEMPTS`).
- `nextAttemptAt` = when the next retry is due (the sweeper's due-row claim key).
- `resolvedAt` is set on `RECOVERED` / `EXHAUSTED`, else `null`.

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

> The schedules themselves are opened/advanced/recovered server-side (the `PAYMENT_FAILED` /
> `PAYMENT_SUCCEEDED` webhook effects + the `DunningSweeper`), not via any HTTP write — see
> [research.md](../research.md) R5.
