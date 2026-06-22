# Contract: Error envelope & status semantics (feature 013)

All errors use the app's standard envelope (the existing `AppException` →
`AppExceptionFilter`): `{ statusCode, code, message, correlationId }`. The `code` is the stable,
client-switchable string; `message` is human/i18n-surfaceable but not the switch key. Frontends
consume the typed error from `@repo/api-client` (403 = no permission / denied; 409 = invalid
state transition — the standing convention).

## Status code semantics

| HTTP | `code` | When |
|---|---|---|
| **400** | `VALIDATION_ERROR` | A DTO failed the global `ValidationPipe` (whitelist + forbidNonWhitelisted): missing `verdict`/`format`, malformed token, no export scope. |
| **403** | `PERMISSION_DENIED` | Default-deny: actor lacks the permission (`attendance:read`/`:manage`), OR a host acts on a session they do not own, OR a participant/auditor attempts a write (override/issue/revoke/finalize). The denial is recorded (`access.denied` via the RBAC guard for a pure permission miss; `attendance.action_denied` for own-scope / state denials, FR-016). |
| **404** | `NOT_FOUND` | Unknown resource OR a **cross-tenant** resource (a foreign `:orgId`, `mediaSessionId`, `recordId`, `certificateId`) — indistinguishable from nonexistent (tenant isolation, FR-033/SC-014). The participant self-view with no record → 404. |
| **409** | `INVALID_STATE` | An invalid state transition that is genuinely a conflict. **Rare here by design**: finalize/issue/export are idempotent and converge (no 409); revoke-of-revoked is an idempotent no-op (200). Reserved for any future precondition (e.g. operating on a session in an incompatible lifecycle state). |
| **200** | — | The public certificate verify ALWAYS returns 200 with a `valid` boolean (a forged token is `valid:false / NOT_VALID_UNKNOWN`, never a 404) so authenticity cannot be probed via status codes. |

## Default-deny + audit pairing (Articles VI/XIV)

- A refused **write** (override/issue/revoke/finalize by a non-permitted or out-of-scope actor)
  → **403** AND a recorded denial. Auditor write attempts on every surface are blocked (read-only
  invariant) and recorded.
- A refused **read** by permission → **403** (the RBAC guard's `access.denied`).
- A **cross-tenant** attempt on any surface (report/export/verify-by-id/override) → **404**,
  never a leak; the public verify returns only the certificate's non-sensitive details.

## Idempotency contract (Article XII)

- `:finalize`, `certificates:issue`, `/export` — safe to retry; concurrent/repeated calls
  converge (the unique keys + guarded upserts); no double-finalize, double-issue, forked result,
  or duplicate certificate (SC-013).
- `:revoke` — revoking an already-revoked certificate returns the current body with no second
  audit event.
- `override` — overriding to the current verdict is a no-op returning the same body.

## Payload safety (Articles IX/XIV / FR-031)

Every audit payload (`attendance.finalized` / `.overridden` / `.certificate_issued` /
`.certificate_revoked` / `.exported` / `.action_denied`) carries **facts only** — ids, counts,
verdict labels, scope/format, an optional reason as a fact — and **never** a raw token, a secret,
message/file content, or recording media. The recorder's forbidden-key scrub
(`password|secret|token|...`) is defense-in-depth on top of the typed constructors.
