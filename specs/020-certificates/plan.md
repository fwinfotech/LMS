# Implementation Plan: Certificates

**Feature ID:** `020-certificates`
**Inputs:** `speckit-prompts/020-certificates/plan.md` · spec: `specs/020-certificates/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). No UI shipped in this slice (a learner
  certificate view/download component was planned for `@repo/ui-*`/`apps/web`; the actual web/mobile
  certificate surfaces landed with 030/032 and the design pass 036).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`, `class-validator`,
  `@repo/shared-kernel` (AggregateRoot, typed errors, Clock, IdGenerator, AuditRecordPort), `@repo/jobs`
  (transactional outbox `appendToOutbox`), `@repo/database`. Public verification code uses Node `crypto`
  (`randomBytes`). The PDF/QR/signing toolchain and BullMQ generation queue from the source prompt were
  **not built** (deferred).
- **Storage:** PostgreSQL — single `certificate` model (`@@unique(tenant_id, course_id, learner_id)`,
  unique `serial`, `@@index(tenant_id, learner_id)`). Plain Prisma CRUD inside a `$transaction` that also
  appends to the outbox; no raw SQL. The separate `completion_criteria`, `certificate_document`, and
  `revocation_record` models from the prompt were folded into the single `certificate` row (status +
  `revoked_at` + `revoke_reason`); document bytes / object storage are out of scope here.
- **Testing:** Vitest — domain via the GATE invariant test (`certificate.invariant.test.ts`) which is also
  the integration test: it stands up the real Prisma repositories for courses/lessons/enrollments/
  progress/certificates against local Postgres and exercises no-cert-before-completion, idempotent
  re-issue, public verify valid→revoked, and unknown-serial-not-valid. (Pure-domain and contract tests
  were collapsed into this end-to-end invariant test for the slice.)
- **Target Platform:** `apps/api` only (issuance evaluation, list-mine, public verification, revocation).
  No worker mode added (no async document generation in this slice).
- **Project Type:** SpecKit "Web application" — `apps/api` + `packages/*`. Implemented as a **single-file
  module** (`certificates.module.ts` holds the controller, DTOs, and module wiring) plus thin
  `domain` / `application` / `infrastructure` directories — the compact pattern used for the small backend
  slices 017–024.
- **Performance Goals:** p95 issuance-evaluation and revocation < 300 ms; p95 public verification
  < 200 ms under the rate limit. Verification is a single indexed unique lookup on `serial`.
- **Constraints:** tenant isolation (IV) on every certificate read/write; append-only audit (II/IX) on
  issuance + revocation; outbox events (VII/XIV) on both transitions; public verification rate-limited
  (30/min/source via the 001 `@RateLimit` decorator) and non-enumerable (24-hex random serial);
  no-cert-before-completion invariant (II); single active certificate per learner per course (II).
  Deferred constitution items: consent gate (VI) on the public name, `Idempotency-Key` header (X) on the
  POSTs, and the localized branded document (XV).
- **Scale/Scope:** thousands of certificates per day at completion bursts; verification is high-read,
  low-write and a candidate for caching (not added in this slice).

## Constitution Check

- [x] Gate 1 (pre-research): no blocking violations. Art. II GATE invariant (no-cert-before-completion +
  single-active) is enforced in the application layer and covered by `test:invariants:gate`. Art. VII/XIV
  satisfied via outbox emit of `CertificateIssued`/`CertificateRevoked` (single producer; consumed by
  021/024). Art. IV tenant filter on every query. Art. V member-manage policy on issue-on-behalf and
  revoke; public verify rate-limited. Art. X typed errors 403/404/409. Recorded deviations below.
- [x] Gate 2 (post-design): re-checked. Deviations from the source prompt (PDF/QR/signing/async
  generation/consent gate/Idempotency-Key header) recorded in Complexity Tracking as intentional
  scope-narrowing for the slice; safety invariants remain green.

## Design notes

- **data-model.md:** `Certificate` aggregate (`status: issued | revoked`) with public `serial` (24-hex,
  non-enumerable), `issuedAt`, `revokedAt`, `revokeReason`. Invariants: "never issued before 100%
  completion" (enforced in the service via `ProgressService.computeFor`) and "at most one active
  certificate per (tenant, course, learner)" (enforced by the unique DB constraint + read-before-create
  + catch-and-return-winner on conflict). Events `CertificateIssued`, `CertificateRevoked` written to the
  outbox in the same transaction as the state change.
- **contracts/:** REST under `/v1` — `POST /v1/courses/:courseId/certificate` (evaluate + issue; returns
  200; self or member-manager), `GET /v1/me/certificates` (learner's list), `POST /v1/certificates/:id/revoke`
  (member-manager only, optional reason ≤ 500 chars), `GET /v1/certificates/verify?serial=` (public,
  unauthenticated, rate-limited 30/60, min-disclosure). Typed errors: 403 (not allowed to issue for
  others / not allowed to revoke / certificate-not-earned), 404 (certificate not found on revoke).
- **application:** `CertificatesService` orchestrates the ports: `issue` (policy check → progress gate →
  read-existing → create + audit), `revoke` (policy check → load → revoke → save + audit), `listMine`,
  `verify` (no auth, minimal payload). Clock + IdGenerator injected for determinism. No HTTP/SQL in the
  service (Art. III).
- **infrastructure:** `PrismaCertificateRepository` implements the domain port; `create`/`save` wrap the
  Prisma write and `appendToOutbox` in one `$transaction`. Conflict on the unique constraint is caught in
  the service and resolved by re-reading the winner (race-safe idempotency).
- **presentation:** thin controller in `certificates.module.ts`; DTOs validated by the global
  ValidationPipe; `JwtAuthGuard` on issue/list/revoke; the public verify route carries `@RateLimit(30, 60)`
  and no guard.
- **frontend:** none in this slice; `GET /v1/me/certificates` is consumed by the learner app surfaces
  added in 030/032/036.
- **observability:** issuance and revocation write `AuditRecord`s (`certificate.issued` /
  `certificate.revoked`) with tenant + actor + resource id + metadata; no PII/serials in the metadata.
- **quickstart.md:** complete a course to 100%, issue → one certificate, list it, verify the serial as
  valid, revoke it, verify again → not valid.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| No branded PDF document, QR code, content hash/signature, or async generation worker | Slice scoped to the issuance + verification + revocation safety core; document rendering and signing add a worker, an object-storage adapter (013), and a render toolchain that were not needed to prove the GATE invariant | Shipping a placeholder document would carry storage/render dependencies without exercising any new safety property; deferred as a follow-up |
| Single `certificate` model instead of separate `completion_criteria` / `certificate_document` / `revocation_record` entities | Completion is read live from 016 progress (no per-course stored criteria yet); revocation is a status + reason on the row; no document exists | Extra tables/joins for state with one owner and no document would be unused complexity |
| No `Idempotency-Key` header on issue/revoke | Idempotency is structural: unique (tenant, course, learner) makes re-issue return the existing cert; revoke is a no-op when already revoked | A request-key store would duplicate a guarantee the schema already provides |
| Consent gate (Art. VI) on the public certificate name not applied | The verify payload exposes no name/PII (only course id + issue date + status), so there is no personal-data exposure to gate in this slice | Gating a flow that exposes no PII adds friction with no privacy benefit |
| Domain/contract tests collapsed into one Postgres-backed GATE invariant test | The invariant test already drives the full issue→verify→revoke path through real repositories; matches the compact 017–024 slice pattern | Separate thin unit/contract suites would re-assert the same behavior the invariant test covers |
