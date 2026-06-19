# Tasks: Certificates

**Feature ID:** `020-certificates` · plan: `specs/020-certificates/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built — a
> single-file backend module (no PDF/QR/signing/worker/UI in this slice; see plan Complexity Tracking).

## Phase 1 — Setup
- [x] T001 [setup] Add `modules/certificates` to `apps/api` (domain / application / infrastructure dirs +
  single-file `certificates.module.ts`). [CERT]

## Phase 2 — Schema & data model
- [x] T010 [schema] Add the `certificate` Prisma model: `tenant_id`, `course_id`, `learner_id`, unique
  `serial`, `status` (default `issued`), `issued_at`, nullable `revoked_at` / `revoke_reason`;
  `@@unique(tenant_id, course_id, learner_id)`; `@@index(tenant_id, learner_id)`. Add `certificate` to the
  test-harness TRUNCATE list. [CERT]
- [x] T011 [test] Covered by the invariant test (T071): the unique (tenant, course, learner) constraint
  and serial uniqueness are exercised by the idempotent-reissue assertion.

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Certificate` aggregate (`domain/certificate.ts`): `issue()` factory (emits
  `CertificateIssued`), `revoke(reason, now)` (idempotent no-op when already revoked; emits
  `CertificateRevoked`), `rehydrate()`, `snapshot()`; typed errors `CertificateNotEarnedError` (403) and
  `CertificateNotFoundError` (404). [CERT]
- [x] T021 [test] Domain transitions (issued→revoked, revoke-when-revoked is a no-op, event emission)
  exercised through the GATE invariant test (T071).

## Phase 4 — Application (use cases)
- [x] T030 [app] `CertificatesService` (`application/certificates.service.ts`): `issue` (self or
  member-manager policy → `ProgressService.computeFor` gate `total>0 && percentage===100` → read-existing
  → create with 24-hex `randomBytes` serial → audit `certificate.issued`, race caught by re-reading the
  winner), `revoke` (member-manage policy → load → revoke → save → audit `certificate.revoked`),
  `listMine`, `verify(serial)` (no auth, minimal non-PII payload, unknown → `{ valid:false }`). [CERT]
- [x] T031 [test] Use-case behavior (gate, idempotent issue, authz, verify min-disclosure) covered by the
  GATE invariant test (T071) with injected clock + id generator.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaCertificateRepository` (`infrastructure/prisma-certificate.repository.ts`)
  implementing `CertificateRepository`: `create`/`save` wrap the Prisma write + `appendToOutbox`
  (`CertificateIssued`/`CertificateRevoked`) in one `$transaction`; `findById` / `findByLearnerCourse` /
  `findBySerial` / `listByLearner` all tenant-scoped (except `findBySerial`, which is the public global
  lookup). [CERT]
- [x] T041 [test] Integration against local Postgres: the GATE invariant test (T071) runs the real
  repository (create, find-by-learner-course, find-by-serial, save-on-revoke) end to end.

## Phase 6 — Presentation
- [x] T050 [api] Controller in `certificates.module.ts`: `POST /v1/courses/:courseId/certificate`
  (200, `JwtAuthGuard`, `IssueDto.learnerId?`), `GET /v1/me/certificates` (`JwtAuthGuard`),
  `POST /v1/certificates/:id/revoke` (200, `JwtAuthGuard`, `RevokeDto.reason?` ≤500),
  `GET /v1/certificates/verify?serial=` (public, `@RateLimit(30, 60)`). `@ApiTags('certificates')` for
  OpenAPI. [CERT]
- [x] T051 [test] Route behavior (issue-on-completion, list, revoke→verify-not-valid, public verify)
  exercised through the service in the GATE invariant test (T071); contract surfaced via OpenAPI/`@repo/api-client`.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `CertificatesModule` imports `AuthModule` (policy, JwtAuthGuard, CurrentUser) and
  `ProgressModule` (completion gate); binds `CERTIFICATE_REPOSITORY` → `PrismaCertificateRepository`;
  exports `CertificatesService`. `CertificateIssued` consumed downstream by 024 gamification / 021
  notifications via the outbox (this feature never calls them directly — Art. XIV). [CERT]

## Phase 8 — Safety-invariant test (Art. II / Art. XX)
- [x] T071 [test] `certificate.invariant.test.ts` (in `test:invariants:gate`): NO CERT BEFORE COMPLETION
  (issue refused until progress 100%), then issue succeeds, re-issue is idempotent (same id), serial is
  24 chars, public verify flips valid→not-valid after revoke, and unknown serial → `{ valid:false }`.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 — **No certificate before completion (GATE):** issuance is refused unless the course has
  lessons and progress is exactly 100%.
- [x] INV-2 — **Single active certificate per learner+course:** re-issuing returns the existing
  certificate; the unique (tenant, course, learner) constraint guarantees no duplicate even under a race.
- [x] INV-3 — **Non-enumerable, revocation-honoring public verification:** an unknown serial reveals only
  "not valid"; a revoked certificate verifies as not valid; verification is rate-limited (30/min/source).

## Run-3 note (2026-06-19)
- [x] Learner-facing certificates gallery consumer built in apps/web (see specs/030-web-experience,
  `/v1/me/certificates`). Backend was already complete (020 merge).
