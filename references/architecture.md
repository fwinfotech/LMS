# LMS Backend Clean Architecture (reference — full 28 sections)

Faithful clean copy of the source *LMS Backend Clean Architecture Document*. The attached `.md` was
truncated at §16; §16–§28 here are recovered from the source PDF. Authoritative for stack and rules;
the constitution encodes these as enforceable Articles.

## 1. Purpose
Backend architecture for a scalable, fast, reliable LMS, to guide implementation by humans and AI
agents. Prioritizes maintainability, testability, domain clarity, operational reliability, performance
under load, safe evolution.

## 2. Architectural Goals
Course & content management; enrollment & access control; progress tracking; assessments/quizzes/
submissions; grading workflows; certificates; notifications & scheduling; audit logging & compliance;
reporting & analytics; third-party integrations & webhooks; multi-tenant readiness.

## 3. Core Technology Stack
Node.js 24 LTS; TypeScript 5.9 strict (`no any`, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`); NestJS 11; REST + OpenAPI 3.1 (`@nestjs/swagger`); generated client in
`packages/api-client` (`openapi-typescript`+`openapi-fetch`, Orval optional); PostgreSQL + Prisma 7 +
`@prisma/adapter-pg`; Redis; object storage + CDN; search service; OpenTelemetry; Sentry; Pino
(`nestjs-pino`); Vitest 4.

## 4. Clean Architecture Principles
Business rules independent of frameworks; domain independent of infrastructure; use cases orchestrate
(don't own persistence); adapters replaceable; thin controllers; isolated DB logic; integrations
behind interfaces. Dependencies point inward: **frameworks → adapters → application → domain**.

## 5. Layered Architecture
- **Domain:** entities, value objects, domain services, events, invariants, domain errors. Imports no
  NestJS/Prisma/Redis/HTTP. Concepts: User, Tenant, Course, Lesson, Enrollment, Progress, Quiz,
  Submission, Grade, Certificate, Notification, AuditRecord.
- **Application:** use cases — coordinate domain, enforce workflows, invoke repos/gateways, manage
  transactions, emit events, return DTO-friendly results. No low-level SQL/transport/framework code.
- **Interface:** REST controllers, request/response DTOs, guards, interceptors, pipes, exception
  filters, Swagger decorators. Translates HTTP ↔ use-case I/O.
- **Infrastructure:** Prisma repos, PG queries, Redis adapters, queue adapters, email/storage/search
  adapters, Sentry/OTel, webhook + third-party clients. Implements interfaces from application/domain.

## 6. Recommended Module Structure
By business capability under `apps/api/src/modules/`: auth, users, tenants, courses, lessons,
enrollments, progress, assessments, submissions, grading, certificates, notifications, schedules,
audit, search, integrations, analytics, billing, common. Each module: controller, application
services, domain objects, repository interfaces, infrastructure adapters, DTOs, tests.

## 7. Recommended Internal Module Shape
`<module>/application/{commands,queries,services,dto}`, `domain/{entities,value-objects,events,errors,
ports}`, `infrastructure/{prisma,cache,search}`, `presentation/http/{<m>.controller.ts,<m>.dto.ts}`.

## 8. Domain Modeling Rules
- **Entities** (identity + lifecycle): User, Course, Enrollment, Submission, Certificate.
- **Value objects** (immutable): EmailAddress, TenantId, CourseSlug, PercentageScore, DueDate,
  Duration.
- **Domain events:** CoursePublished, LearnerEnrolled, SubmissionReceived, GradeCalculated,
  CertificateIssued, NotificationQueued — emitted reliably, preferably via an **outbox**.
- **Invariants:** enrollment belongs to exactly one tenant; submission not graded before it exists;
  certificate not issued before completion; course not published if required content missing; audit
  records append-only.

## 9. Use Case Design Rules
Each use case does one thing (CreateCourse, PublishCourse, EnrollUser, RecordLessonCompletion,
SubmitAssessment, GradeSubmission, IssueCertificate, ProcessWebhook). Use cases validate preconditions,
call repos via interfaces, wrap transactions, emit events, return a clean model. They must not contain
HTTP code, talk to Prisma/Redis from controllers, format responses, or send email except via a gateway.

## 10. API Design Rules
Resource-oriented REST; nouns; verbs only for non-CRUD actions (`POST /courses/:id/publish`,
`POST /grading/jobs/:id/retry`). Stable request/response models; explicit versioning later. OpenAPI
3.1 authoritative; every route documented; generated client kept in sync. Explicit DTOs in/out; never
expose DB models; validate all inbound globally.

## 11. Validation Rules
Internal: `ValidationPipe` (`whitelist:true`, `forbidNonWhitelisted:true`) + class-validator/
class-transformer. External (DigiLocker/CRS payloads, third-party webhooks, callbacks, any untrusted
JSON): **Zod** at the boundary, before the application layer.

## 12. Persistence Rules
Prisma for CRUD/tx/repos/migrations; raw SQL for hot queries, complex reporting, row locking, queue
picking, `SKIP LOCKED` scheduling, aggregation, perf-critical joins. Intentional indexes; short tx;
no N+1; read replicas for reporting; append-only audit; separate OLTP/OLAP as it grows. Non-declarative
constraints in `prisma/migrations-extra/append_only.sql` (safety-delay CHECKs; append-only triggers on
`audit_log` and `consent_record`).

## 13. Caching Rules
Redis for read-through cache, rate limiting, token buckets, short coordination, job locking, hot
lookups. Not a source of truth. Explicit TTLs; invalidate on write; namespaced keys; cache misses
normal; correctness independent of cache.

## 14. Background Job & Scheduling Rules
`@nestjs/schedule` for simple ticks; Postgres `FOR UPDATE SKIP LOCKED` for durable picking; BullMQ +
Redis for delayed durability/retry. Jobs idempotent, retry-safe, bucketed by due time; missed ticks
alarm; long tasks never block the API. Candidates: email, certificate gen, video/file processing,
imports/exports, analytics flush, notification/grading fan-out, webhook retry, search indexing.

## 15. Search Architecture
Dedicated search service, separate from the primary DB as scale grows (course/lesson/user/tenant
search, admin filters, discovery). Indexing is asynchronous and never blocks the request path.

## 16. File and Media Architecture
Store/serve large assets outside the API: object storage + CDN; do not proxy large media through
NestJS; do not store blobs in PostgreSQL without a specific reason; use signed URLs / secure access.
Typical assets: videos, PDFs, images, certificates, assignment uploads, exports.

## 17. Multi-Tenant Architecture
If serving more than one organization, design isolation early. Default: single database, shared
schema, `tenant_id` on all tenant-scoped records, strong tenant-aware indexes, tenant-aware
authorization at service boundaries. Every tenant-scoped query filters by tenant; tenant identity is
explicit in the application layer, never inferred implicitly from the DB. Schema-/DB-per-tenant later
for stricter isolation.

## 18. Security Architecture
- **Authentication:** secure strategy; session or JWT per frontend/deployment.
- **Authorization:** RBAC required; ABAC where the domain needs it; enforce in the application layer,
  not only controllers.
- **Controls:** rate limiting; input validation; output encoding; CSRF for cookie flows; secrets
  management outside code; encryption-at-rest for sensitive fields; mandatory audit trail for
  sensitive actions.
- **Sensitive data:** never log secrets/tokens; redact PII in operational logs; keep audit logs
  separate from application logs.

## 19. Logging and Observability
Pino structured JSON with correlation IDs on every request; redact sensitive values. OpenTelemetry
traces for HTTP, DB, queues, external calls. Sentry for exceptions/alerts. Required signals: request
latency, DB query latency, queue lag, job success/failure rates, retry counts, missed schedule ticks,
webhook failure rates, search-indexing lag, notification delivery failure rates, grading latency.

## 20. Audit Architecture
Audit logs tamper-evident and append-only: never updated/deleted; normalized event metadata;
hash-chain where required; separate from application logs; required for sensitive actions. Auditable:
role changes, enrollment changes, grade changes, certificate issuance, consent updates, administrative
access changes, PII access events.

## 21. Error Handling Rules
Domain errors for business-rule violations; application errors for orchestration failures;
infrastructure errors for external issues. Never leak stack traces. Stable error shapes;
machine-readable error codes; correlation IDs in responses. Retry only safe operations; exponential
backoff for transient external failures; do not retry non-idempotent writes without protection.

## 22. Testing Strategy
- **Unit:** domain rules, use cases, validators, guards, utilities.
- **Integration:** repositories, DB transactions, raw SQL, job handlers, external adapter boundaries.
- **Contract:** OpenAPI output, generated-client compatibility, request/response schema stability.
- **Async:** retries, idempotency, queue deduplication, delayed jobs, missed-tick handling.
- **Load (mandatory pre-launch):** p95/p99 latency, throughput, DB contention, queue lag, worker
  saturation, cache effectiveness.

## 23. Deployment Model
Deployable units: API, worker, scheduler, webhook-consumer, search-indexing, analytics-ingestion.
Scale in order: optimize schema/queries → caching → background workers → read replicas → search
service → separate analytics → split services only when necessary. Start as a modular monolith or
small set of services; don't over-split early.

## 24. Repository and Code Ownership Rules
Ownership by layer: domain owns rules; application owns orchestration; infrastructure owns technical
implementations; interface owns request/response handling. DI: inject repository interfaces (not
Prisma clients) into use cases; inject external services through gateway interfaces; keep
implementations in infrastructure modules. Avoid: business logic in controllers; SQL in HTTP handlers;
exposing Prisma models; coupling domain to framework decorators; rules living only in DB constraints.

## 25. Example Domain Boundaries
Auth & Identity (login, registration, password reset, sessions, MFA, token lifecycle); Tenants &
Organizations (tenant creation, org settings, tenant policies, branding & access boundaries); Courses
(lifecycle, publishing, curriculum, metadata); Lessons & Content (content, attachments, visibility,
sequencing); Enrollment & Progress (joining, completion, progress calc, access checks); Assessments &
Submissions (quiz definitions, attempts, submission capture, scoring); Grading (automated, manual,
review workflow, finalization); Certificates (eligibility, generation, revocation); Notifications
(email, in-app, reminders, retries); Audit & Compliance (consent records, audit trails, evidence
retention, tamper-evident history); Reporting & Analytics (dashboards, cohort analysis, usage metrics,
exports); Integrations (webhooks, DigiLocker/CRS, third-party systems, retry handling).

## 26. Performance Rules
Thin request handlers; minimize synchronous work in the request path; avoid unnecessary joins in hot
endpoints; paginate everywhere large result sets exist; cache safe read-heavy data; prefer eventual
consistency for non-critical side-effects; isolate heavy jobs from the API path. Hotspots: course
browsing, login, enrollment, quiz submission, progress updates, dashboard loads, report generation,
webhook processing.

## 27. Production Readiness Checklist
OpenAPI spec complete; generated client up to date; strict TS compiles clean; migrations reproducible;
append-only constraints active; audit logs tamper-evident; rate limiting works; Redis configured &
monitored; job retries + DLQ tested; tracing & logging operational; Sentry receiving errors; load
tests meet budgets; backups & recovery verified; rollback procedure documented.

## 28. Final Recommendation
Keep the stack centered on Node.js 24, NestJS 11, TS 5.9 strict, PostgreSQL, Prisma 7, Redis, OpenAPI
3.1, Pino, OpenTelemetry, Sentry, Vitest. The winning combination is not a different language — it is
clean boundaries, strong contracts, reliable background processing, careful database design,
asynchronous side-effects, excellent observability, and deliberate tenant-aware architecture.
