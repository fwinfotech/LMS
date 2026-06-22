# Contract: Shared error envelope + 4xx semantics (036)

Every error returns the repo's standard envelope (`AppException` → the global filter): a stable
machine-readable `code` (clients branch on `code`, not on the HTTP status alone) and a
human-readable `message`. The matter-specific codes live in
`apps/api/src/common/error-codes.ts`.

## Envelope

```jsonc
{
  "statusCode": 409,
  "code": "MATTER_ALREADY_CLOSED",
  "message": "This matter is already closed",
  "correlationId": "…"   // echoed for log/audit correlation
}
```

## Codes used by feature 036

| HTTP | `code` | When |
|---|---|---|
| 404 | `NOT_FOUND` | An unknown/foreign matter, link, link target, exhibit source, or recording — cross-tenant indistinguishable from nonexistent (tenant isolation, SC-004). |
| 409 | `MATTER_ALREADY_CLOSED` | A `close` against a matter already CLOSED (guarded transition, never coerced). |
| 409 | `MATTER_CLOSED` | An exhibit introduction / certification against a CLOSED matter (no further evidence). |
| 409 | `RECORDING_NOT_CERTIFIABLE` | A §65B certify of a recording not FINALIZED with an intact `contentHash`, or with an integrity mismatch (FR-005). |
| 409 | `RECORDING_ALREADY_CERTIFIED` | A re-certify of a recording that already has a standing certification (FR-006; the `@@unique([recordingId])` primitive). |
| 403 | `PERMISSION_DENIED` | A non-permitted actor (no `matter:read`/`matter:manage`); the Auditor on any mutation; a HOST on any matter surface. Recorded by the RBAC guard. |
| 403 | `MFA_ENROLLMENT_REQUIRED` | An Owner/Admin without MFA on any `matter:manage` mutation (`matter:manage` is privileged). |
| 400 | `VALIDATION_FAILED` | A missing/over-long field, a non-empty violation, or an unknown enum value (the global `ValidationPipe`, `whitelist` + `forbidNonWhitelisted`). |

## Notes

- **404 over 403 for cross-tenant.** A foreign-org matter/target is **404**, not 403 — the
  tenant client makes another org's rows invisible, so they are indistinguishable from
  nonexistent (the isolation guarantee; `INV-MATTER-TENANT-ISOLATED`).
- **409 vs idempotent convergence.** `create` (on `caseNumber`) and `addLink` (on the link
  tuple) do NOT 409 on a duplicate — they converge and return the existing row (Article XII).
  Only the deliberately-one-time actions 409: `close` (double-close),
  `certify` (re-certify / un-certifiable). `bulkPlace` is idempotent (no 409).
- **Append-only refusals are DB-level**, not an API error: the `matter_exhibit` /
  `recording_certification` triggers refuse a direct UPDATE/DELETE at the database — the API only
  ever inserts these rows, so no public path can mutate them.
