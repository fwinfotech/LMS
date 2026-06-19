# API Contracts: Certificates

**Feature ID:** `020-certificates` · base path `/v1` · tag `certificates`

> Surfaced in the OpenAPI 3.1 doc and regenerated into `@repo/api-client`. Errors use the shared typed
> envelope (machine-readable code + correlation id). Status codes below reflect the shared-kernel error
> classes actually thrown.

## POST /v1/courses/{courseId}/certificate — issue (evaluate + issue)
- **Auth:** `JwtAuthGuard`. Returns **200** (not 201) on success.
- **Body:** `{ learnerId?: string }` — omitted ⇒ issue for the caller; present ⇒ issue on behalf of
  another learner (requires member-manage policy).
- **Behavior:** evaluates `ProgressService.computeFor`; issues exactly one certificate when the course is
  100% complete; idempotent — returns the existing certificate if one already exists for (tenant, course,
  learner).
- **Response:** `{ id, courseId, learnerId, serial, status, issuedAt }`.
- **Errors:**
  - **403** `ForbiddenError` — caller tries to issue for another learner without member-manage rights.
  - **403** `CertificateNotEarnedError` — course not yet complete (progress < 100% or no lessons). *(the
    no-cert-before-completion GATE; conceptually a 409 invalid-state but modeled as a forbidden action.)*
- **Idempotency:** structural via `@@unique(tenant, course, learner)` + read-existing + catch-winner; no
  `Idempotency-Key` header (deferred).

## GET /v1/me/certificates — list mine
- **Auth:** `JwtAuthGuard`.
- **Behavior:** returns the caller's certificates for their tenant, most-recent-first.
- **Response:** `Array<{ id, courseId, learnerId, serial, status, issuedAt }>`.
- *(no pagination — list is small; tracked deviation from Art. X pagination convention.)*

## POST /v1/certificates/{id}/revoke — revoke
- **Auth:** `JwtAuthGuard` + member-manage policy. Returns **200**.
- **Body:** `{ reason?: string }` — max length 500.
- **Behavior:** flips the certificate to `revoked` (idempotent — no-op if already revoked), records
  `revokedAt`/`revokeReason`, emits `CertificateRevoked`, writes `certificate.revoked` to the audit trail.
- **Response:** `{ id, courseId, learnerId, serial, status, issuedAt }` (status now `revoked`).
- **Errors:**
  - **403** `ForbiddenError` — caller lacks member-manage rights.
  - **404** `CertificateNotFoundError` — no such certificate in the caller's tenant.

## GET /v1/certificates/verify?serial={serial} — public verification
- **Auth:** none (public). **Rate-limited** `@RateLimit(30, 60)` (30 requests / 60 s / source).
- **Behavior:** looks up the serial globally; minimal, non-PII disclosure.
- **Response (known serial):** `{ valid: boolean, status: 'issued' | 'revoked', courseId, issuedAt }` —
  `valid` is `true` only when `status === 'issued'`.
- **Response (unknown serial):** `{ valid: false }` — nothing else (non-enumerable).
- **No personal data** is ever returned (no learner name/id, no tenant).

## Typed-error summary
| Code | When |
|---|---|
| 403 | issue-for-other without rights; not-earned (GATE); revoke without rights |
| 404 | revoke a certificate that does not exist in the tenant |
| 429 | public verify beyond 30/min/source (rate limit) |

## Events emitted (not HTTP)
- `CertificateIssued`, `CertificateRevoked` — via the outbox; consumed by 021/024.
