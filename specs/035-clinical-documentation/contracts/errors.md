# Contract — Error envelope + clinical error codes (035)

All clinical errors use the shared error envelope (`apps/api/src/common/app.exception.ts` → the global exception filter): a JSON body `{ code, message, details?, correlationId }` with the matching HTTP status. Clients branch on `code` (the stable contract), never on the message. The codes are registered in `apps/api/src/common/error-codes.ts` (`ERROR_CODES` → the `ErrorCode` union).

## Clinical-specific codes

| Code | HTTP | When | Audited |
| --- | --- | --- | --- |
| `CLINICAL_RECORD_NOT_FOUND` | 404 | A record/version addressed by id is not visible under the tenant (default-deny / cross-org; INV-3), or the requested version does not exist | `clinical.access_denied` (on the body route) |
| `CLINICAL_BODY_DENIED` | 403 | A body read refused: a non-author without `consent:manage` (default-deny; INV-2) | `clinical.access_denied` (reason `default_deny_not_author`) |
| `CLINICAL_INSTRUMENT_INVALID` | 422 | A SCREENING instrument id/answers failed the frozen-catalog scorer: a non-int/out-of-range value, an unknown instrument, or a missing/unknown item (FR-001/FR-002); also when a SCREENING create omits `instrumentId`/`answers` | — (nothing written) |
| `CLINICAL_ICD10_INVALID` | 422 | An ICD-10 code outside the frozen tele-therapy catalog was supplied, or a diagnoses POST with no valid code (FR-007) | — (nothing written) |
| `CLINICAL_BODY_UNAVAILABLE` | 410 | The encrypted body blob was retention-deleted / is unreadable; the `contentHash` + evidence survive (FR-009) | `clinical.access_denied` (reason `body_unavailable`) |
| `CLINICAL_INVALID_STATE` | 409 | An amend/code against a record not in an amendable state (e.g. `RETENTION_DELETED`), or an exhausted version-sequence retry under concurrency | — |

## Reused codes

| Code | HTTP | When |
| --- | --- | --- |
| `PERMISSION_DENIED` | 403 | A non-permitted actor (e.g. a HOST authoring, which needs `consent:manage`) — emitted by the `PermissionsGuard` (records `access.denied`) |
| `VALIDATION_FAILED` | 400 | A class-validator DTO violation (bad/extra field, length, type) caught by the global `ValidationPipe` |

## Semantics notes

- **404 vs 403 (Article VII).** A cross-tenant record is `404 CLINICAL_RECORD_NOT_FOUND` (indistinguishable from nonexistent) — never `403` — so existence is not leaked across orgs.
- **403 vs 404 on the body route.** Once a record IS visible under the tenant, a default-deny refusal is `403 CLINICAL_BODY_DENIED` (the record exists, the actor may not read its body). A record not visible under the tenant is `404`.
- **422 is for content validity** (instrument answers, ICD-10 codes) — a well-formed request whose clinical content fails the frozen-catalog rules. A malformed request shape (missing required `body`, extra field) is `400 VALIDATION_FAILED` from the `ValidationPipe`.
- **410 is terminal-but-evidential.** A retention-deleted body returns `410`; the metadata/version chain + `contentHash` remain readable via the index/detail (the evidence survives).
- Every refusal/denial on the body route is recorded in BOTH the append-only `ClinicalAccessEvent` ledger and the 009 `AuditRecorder` (`clinical.access_denied`), PII-free.
