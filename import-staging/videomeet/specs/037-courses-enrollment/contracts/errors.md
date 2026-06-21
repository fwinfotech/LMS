# Contract — Errors (037)

All errors use the shared envelope `{ statusCode, code, message, correlationId }` (the repo `AppException` shape). Clients branch on `code`, never the message.

## Feature error codes (`apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `COURSE_NOT_FOUND` | 404 | A course / cohort / enrollment / completion addressed by id is not visible under the tenant + HOST own-scope (cross-org or own-scope isolation — indistinguishable from nonexistent; FR-007/FR-008) |
| `COURSE_CONFLICT` | 409 | A duplicate course/cohort slug, an invalid lifecycle transition (publish an ARCHIVED course; add a session / enroll on a non-OPEN cohort), or no uncertified attended record to anchor a completion certificate (Article XII) |
| `COHORT_FULL` | 409 | An enroll over `Cohort.capacity` with no waitlist (capacity-bounded; FR-002) |
| `COMPLETION_NOT_PASSED` | 409 | A completion certificate requested for a `CohortCompletion` whose outcome is not PASSED (NO-CERTIFICATE-BEFORE-COMPLETION; FR-005) |

## Reused platform codes

| Code | HTTP | When |
| --- | --- | --- |
| `PERMISSION_DENIED` | 403 | A non-permitted actor (no `course:read`/`course:manage`); an AUDITOR attempting a manage; a HOST manage outside own-scope (default-deny; FR-008) |
| `VALIDATION_FAILED` | 400 | A request body/param fails the global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform) — missing/extra/ill-typed field |

## Semantics notes

- **Tenant + own-scope collapse to 404 (Article VII / FR-007/FR-008):** a foreign `:orgId`, a cohort in another org, and a cohort owned by another instructor (for a HOST) all surface as `COURSE_NOT_FOUND` — never a 403 that would leak existence.
- **Idempotent operations never error on repeat (Article XII):** re-publish/re-archive, re-enroll, re-withdraw, re-finalize, and re-issue a certificate are no-op returns (a duplicate CREATE on `(org, slug)` is the one conflict, by design — `COURSE_CONFLICT`).
- **Server-authoritative completion:** there is no error path for "client asserted a wrong outcome" because no request can assert an outcome (FR-004).
- **Append-only completion (FR-006):** a direct DB UPDATE of a fact column / DELETE of a `cohort_completion` row is refused by the trigger with a `... immutable | append-only | refused` exception (not a normal API path; it backs the immutability guarantee).
