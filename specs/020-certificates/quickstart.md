# Quickstart: Certificates

**Feature ID:** `020-certificates`

> Demonstrates the slice end-to-end: complete a course → issue exactly one certificate → list it →
> verify the public code → revoke → verify flips to not-valid. Backend only (no UI in this slice).

## Prerequisites
- Local Postgres running with the schema applied (see `local-postgres-db-tests` memory; set
  `TEST_DATABASE_URL` / `DATABASE_URL`).
- Features 008 (auth), 011/012 (courses/lessons), 015 (enrollments), 016 (progress) present — they are,
  on `main`.

## Fastest path — the GATE invariant test
The end-to-end slice is exactly what `certificate.invariant.test.ts` exercises:

```bash
# from repo root
pnpm test:invariants:gate
# or just this feature's invariant file:
pnpm --filter @repo/api vitest run src/modules/certificates/certificate.invariant.test.ts
```
It: creates + publishes a course with one lesson, enrolls a learner, asserts issuance is **refused**
before completion, records the completion (progress → 100%), issues a certificate, asserts re-issue is
**idempotent** (same id) and the serial is 24 chars, verifies the serial as **valid**, revokes as an
org_admin, and asserts verification flips to **not valid**. An unknown serial returns `{ valid:false }`.

## Manual demo over HTTP
Boot the API (`pnpm --filter @repo/api build && node apps/api/dist/main.js`). With a learner JWT
(`Authorization: Bearer …`) and `X-Org-Id` for the tenant:

1. **Issue before completion → refused (403):**
   ```
   POST /v1/courses/{courseId}/certificate
   → 403 certificate_not_earned   # the no-cert-before-completion GATE
   ```
2. **Complete the course** (016): `POST /v1/courses/{courseId}/lessons/{lessonId}/complete` until
   `GET /v1/courses/{courseId}/progress` shows 100%.
3. **Issue → one certificate (200):**
   ```
   POST /v1/courses/{courseId}/certificate
   → 200 { id, courseId, learnerId, serial, status:"issued", issuedAt }
   ```
   Re-POST → same `id` (idempotent).
4. **List mine:** `GET /v1/me/certificates` → array containing the certificate.
5. **Verify (public, no auth):**
   ```
   GET /v1/certificates/verify?serial={serial}
   → { valid:true, status:"issued", courseId, issuedAt }
   ```
   Repeat > 30×/min from one source → rate-limited (429).
6. **Revoke (org_admin / member-manager):**
   ```
   POST /v1/certificates/{id}/revoke   body: { "reason": "issued in error" }
   → 200 { ..., status:"revoked" }
   ```
7. **Verify again:** `GET /v1/certificates/verify?serial={serial}` → `{ valid:false, status:"revoked", … }`.
8. **Unknown serial:** `GET /v1/certificates/verify?serial=deadbeef` → `{ valid:false }` (nothing else).

## What you will NOT see in this slice
No branded PDF download, no QR code, no cryptographic signature, no async generation worker — those are
documented follow-ups (see `plan.md` Complexity Tracking). Learner certificate UI ships with 030/032/036.
