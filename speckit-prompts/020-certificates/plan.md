Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build a `certificates` module organized by business capability (Art. XII) around a `Certificate`
aggregate, with a completion-criteria evaluator, an asynchronous certificate-document generation job
(rendering a branded PDF stored via the 013 media capability), cryptographic signing/hashing of the
certificate contents plus an embedded QR code, a `CertificateIssued` domain event via the outbox, a
rate-limited, non-enumerable public verification endpoint, and a revocation state — plus learner
certificate view/download UI. This is a GATE feature: do not begin until the completion + grading
safety invariants (016, 019) are green; it adds the "no-cert-before-completion" invariant to
`test:invariants:gate`.

Constitution Check (Gate 1 — pre-Phase 0): confirms compliance with Art. II (the no-cert-before-
completion invariant enforced in the domain, plus single-active-certificate-per-learner-per-course;
covered by `test:invariants:gate`), Art. VII (idempotent, retry-safe, DLQ-backed generation/signing
jobs; outbox for `CertificateIssued`/`CertificateRevoked`; document prep never blocks issuance), Art.
IX (Prisma CRUD + soft-delete; raw SQL only for `FOR UPDATE SKIP LOCKED` queue picking and hot
verification lookups; document bytes live in media/object storage, never Postgres), Art. IV (every
certificate carries `tenant_id`, tenant-filtered, no cross-tenant issue/read/revoke), Art. V (resource-
scoped instructor/org-admin checks for revocation in the application layer; rate-limited and
non-enumerable public verification; no PII/secrets in logs), Art. VI (consent-gate personal-data
exposure on the public certificate), Art. X (typed errors 403/409/422; `Idempotency-Key` on
issue/revoke domain actions; pagination + `/v1`; min-disclosure public verification), Art. XI
(OpenAPI-first), Art. XIII (issuance/generation latency + failure signals), Art. XIV (single subscriber
per emitted event; this feature produces `CertificateIssued` for 021/024 to consume, never calls them
directly), Art. XV (localized certificate template + branding, region-correct issue date). Re-run the
identical check at Gate 2 (post-Phase 1) and record any deviation in Complexity Tracking.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); certificate view/download UI is React 19 / RN New Arch.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis + BullMQ, @nestjs/swagger,
  Zod (boundary validation of any external verification/credential-locker callback), a PDF rendering
  toolchain behind a port, a deterministic hashing + signing primitive (content hash + signature) and a
  QR-code generator behind a port, the 013 `ObjectStoragePort`/CDN for document storage and delivery;
  `@repo/ui-web`/`@repo/ui-native` + TanStack Query v5 for the certificate UI.
- Storage: PostgreSQL — `certificate`, `completion_criteria`, `certificate_document`, `revocation_record`
  models; raw SQL for `FOR UPDATE SKIP LOCKED` generation-queue picking and a hot, indexed public-
  identifier verification lookup; certificate document bytes live in object storage via 013, never in Postgres.
- Testing: Vitest — unit (criteria evaluator, no-cert-before-completion + single-active-certificate
  invariants, content-hash/signature, verification min-disclosure, revocation transitions), integration
  (Prisma repos, raw-SQL picker + verification lookup, PDF/signing/QR/storage adapters against fakes,
  consumption of 016 progress + 019 grade state), contract (OpenAPI + regenerated `@repo/api-client`,
  Zod schema for any external callback), async (generation idempotency, retry/backoff, DLQ, missed-tick
  alarms, outbox `CertificateIssued`/`CertificateRevoked`), load (public verification p95 under rate limit);
  plus the Art-II safety-invariant test added to `test:invariants:gate`.
- Target Platform: api (issuance evaluation, verification, revocation) + worker (certificate-generation
  mode); shared certificate UI in `@repo/ui-*` consumed by `apps/web`.
- Project Type: SpecKit "Web application" structure — `apps/api` + `apps/worker` + `packages/*`; this is
  a backend-first feature that ships a certificate view/download component into `@repo/ui-web`/
  `@repo/ui-native` (the 4-app monorepo extension), but adds no new app shell of its own.
- Performance Goals: p95 issuance-evaluation and revocation < 300 ms; p95 public verification < 200 ms
  under the rate limit; 99% of certificate documents available within 2 min of issuance; generation off
  the request path.
- Constraints: tenant isolation (IV) on every certificate; consent gate (VI) on personal-data exposure;
  append-only audit (II/IX) on issuance + revocation; `Idempotency-Key` (X) on issue/revoke; pagination
  + `/v1` (X); public verification rate-limited (default 30/min/source) and non-enumerable; no-cert-
  before-completion invariant (II); single active certificate per learner per course (II).
- Scale/Scope: thousands of certificates issued/day at peak (course-completion bursts); millions of
  certificates verifiable over time; public verification is high-read, low-write and cache-friendly.

Design notes:
- data-model.md: `Certificate` aggregate (status: Issued | Revoked) + VOs `CertificateId`/public
  identifier, `ContentHash`, `Signature`, `IssueDate` (timezone-aware), `VerificationCode`;
  `CompletionCriteria` (per-course required-progress and/or grade-threshold rule), `CertificateDocument`
  (storage reference + prepared/in-progress state), `RevocationRecord` (reason, actor, time) entities;
  invariants "never Issued before criteria met" and "at most one active certificate per learner+course";
  events `CertificateIssued`, `CertificateRevoked` via outbox. Prisma models with `tenant_id` +
  tenant-aware indexes, a unique constraint on (tenant, course, learner) for active certificates, and a
  non-enumerable indexed public identifier; soft-delete default; migrations reuse 002 conventions
  (issuance/revocation captured append-only via the 025 audit trail, no new triggers).
- contracts/: REST in OpenAPI 3.1 — `POST /v1/certificates/issue` (evaluate criteria + issue,
  Idempotency-Key; typically driven by the issuance evaluation on completion), `GET /v1/certificates`
  (learner's certificates, paginated), `GET /v1/certificates/:id` (detail + document delivery link via
  013), `POST /v1/certificates/:id/revoke` (Idempotency-Key, reason required, resource-scoped), and the
  public, unauthenticated, rate-limited `GET /v1/verify/{publicId}` (min-disclosure result). Typed
  errors: 403 consent/authorization, 409 invalid-state (issue-before-completion, double-issue, revoke
  already-revoked), 422 validation; regenerate `@repo/api-client`.
- application: use cases `EvaluateAndIssueCertificate`, `GenerateCertificateDocument`,
  `VerifyCertificate`, `RevokeCertificate`, `ListLearnerCertificates`; transactional boundaries wrap
  certificate state + outbox writes; the evaluator reads 016 progress + 019 finalized-grade state through
  ports; no HTTP/SQL/render/storage SDK in use cases (Art. III).
- infrastructure: Prisma repos implementing domain ports; a PDF-render adapter, a hash+signature adapter,
  a QR adapter, and the 013 `ObjectStoragePort`/CDN delivery adapter; BullMQ queue `certificates.generate`
  with retry/backoff + DLQ + missed-tick alarms; raw-SQL `SKIP LOCKED` picker and the verification lookup;
  Redis for the verification rate-limit token bucket, idempotency, and a short-TTL verification cache
  (never source of truth, Art. VIII); a `CompletionPort`/`GradePort` consuming 016/019.
- presentation: thin controllers; DTOs validated by the global ValidationPipe; tenant-scope + ownership
  guards on issue/revoke/list; `Idempotency-Key` on issue/revoke POSTs; the public verify route is
  rate-limited, non-enumerable, and min-disclosure; never log signed URLs, signatures, or PII.
- frontend: a certificate view/download component in `@repo/ui-web` + `@repo/ui-native` (issued list,
  detail with QR + verification link, document download via 013 delivery link, in-progress and revoked
  states) over `@repo/api-client` via TanStack Query; design-system styled; localized; region-correct
  issue date; a11y (keyboard, screen-reader-announced status, reduced-motion).
- observability: spans for evaluate/issue/generate/verify/revoke; log fields certificate id + tenant +
  status + actor (no PII/signatures); SLO signals issuance latency, generation latency, generation-
  failure/DLQ depth, verification request rate, and verification-error rate.
- quickstart.md: complete a course so criteria are met, watch a single certificate issue, run the
  generation worker to produce the branded document, download it, scan/verify the public code as valid,
  then revoke it and confirm verification flips to revoked end-to-end.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
