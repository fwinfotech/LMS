# Lumen LMS — Feature Roadmap (auto-mode, SpecKit-driven)

The full build as an ordered list of spec-kit features with **pre-written `/speckit.specify` and
`/speckit.plan` prompts**. Work top to bottom, one feature per session/PR. Backend-first; some
features are hard-gated (see the Gate column). Built from the LMS Clean Architecture doc (28 §§),
the Lumen design export, and the user's DMS roadmap format.

> **What this file is:** the reviewable master. On approval it is materialized to
> `docs/lumen-feature-roadmap.md`, split into `speckit-prompts/<id>/{specify.md,plan.md}`, and
> accompanied by `.specify/memory/constitution.md`, `scaffold/spec-template-dod-block.md`, and
> `references/{backend-stack,frontend-stack,design-system,architecture,capability-ids}.md`.

> **Prereqs (do once):** `git init` + `specify init`; constitution v1.0.0 → `.specify/memory/
> constitution.md`; paste `scaffold/spec-template-dod-block.md` into `.specify/templates/
> spec-template.md`. With those, **tests (Art. XX), the frontend stack (Art. XIX), the OpenAPI
> contract (Art. XI), strict TS (Art. XVII), a11y/design-system (Art. XVI), tenant isolation (Art.
> IV) and consent (Art. VI) are inherited by every spec** — so the prompts below stay lean.

## The loop (run per feature)
```bash
git checkout -b <branch-from-the-table>
```
Then in Claude Code:
1. `/speckit.specify "<the specify prompt>"`
2. `/speckit.clarify` *(skip only where Path = fast; fold answers into specify)* — you answer
3. `/speckit.plan "<the plan prompt>"`
4. `/speckit.tasks "One test task per code task (Art. XX); tag tasks with the capability IDs."`
5. `/speckit.analyze` — you review (always; pre-code checkpoint)
6. `/speckit.implement "Each code task ships with its test; not done until the test passes. Obey the constitution."`
7. Gate + ship: `pnpm turbo run typecheck lint build && pnpm turbo run test:integration && pnpm test:invariants:gate` → one PR titled with the feature ID → merge when `ci.yml` is green → next.

**[+SUFFIX]** (appended to every plan prompt; written here once, inlined in each generated file):
> "Backend per `references/backend-stack.md`, frontend per `references/frontend-stack.md`, UI per
> `references/design-system.md` (`@repo/design-tokens` + `@repo/ui-web`/`@repo/ui-native`). OpenAPI-
> first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article
> XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the
> constitution compliance check at both gates."

## Constitution (v1.0.0) — anchored Articles
I Spec-Driven Supremacy · II Domain Integrity & Invariants · III Use-Case Purity · IV Multi-Tenancy ·
V Security · VI Privacy/Consent/DPDP · VII Reliable Async · VIII Caching · IX Persistence · X API &
Error Semantics · **XI Contract-First** · **XII Clean/Hexagonal** · XIII Observability · XIV Domain
Events/Outbox · XV i18n · XVI Accessibility & Design System · **XVII Strict TS** · XVIII Boundary
Validation · **XIX Frontend** · **XX Testing & Gates**.  *(Full text generated to `constitution.md`.)*

## Order at a glance
Path **full** = run `/speckit.clarify`; **fast** = may skip. Bootstrap 000–005 is an implicit dep of all.

| # | Branch / folder | Implements | Articles | Path | Reuses | Gate / depends on |
|---|---|---|---|---|---|---|
| 000 | `000-monorepo-tooling` | DS,OBS | I,XVII,XX | setup | — | first |
| 001 | `001-api-platform` | SEC,OBS,PERF | X,XI,XII,XIII,XVIII | setup | shared-kernel | 000 |
| 002 | `002-database-foundation` | — | II,IX | setup | — | 000 |
| 003 | `003-jobs-events-foundation` | — | VII,XIV | setup | — | 001,002 |
| 004 | `004-design-system` | DS,A11Y | XVI,XIX | setup | — | 000 |
| 005 | `005-frontend-foundation` | UX | XV,XVI,XIX | setup | ui-web,ui-native | 001,004 |
| 006 | `006-tenancy-organizations` | TEN | IV,XII | full | shared-kernel | first feature |
| 007 | `007-i18n-localization` | I18N | XV | fast | — | 001,005 |
| 008 | `008-auth-identity-authorization` | AUTH,SEC | V,X,XII | full | shared-kernel | 006 |
| 009 | `009-consent-compliance` | CNS | VI,XVIII | full | — | 008,002,003 |
| 010 | `010-users-profiles` | USR | VI,XII | fast | — | 008,009 |
| 011 | `011-courses-management` | CRS | II,XII,XIV | full | core-domain | 006,008,003 |
| 012 | `012-lessons-content` | LSN | II,XII | fast | — | 011 |
| 013 | `013-files-media` | MED,SEC | VII,IX | full | jobs(003) | 001,003 |
| 014 | `014-catalog-search` | SRCH | VII,XII | fast | jobs(003) | 003,011,012,006 |
| 015 | `015-enrollments-access` | ENR | II,IV,X | full | core-domain | 011,008,006,003 |
| 016 | `016-progress-tracking` | PRG | II,III | full | core-domain | 015,012 |
| 017 | `017-assessments-quizzes` | ASMT | II,XV | full | — | 011,012,007 |
| 018 | `018-submissions` | SUB | II,X,XVIII | full | core-domain | 017,015,003,013 |
| 019 | `019-grading-workflows` | GRD | II,VII,XII | full | core-domain | **GATE:** invariants 015–018 green; 003,006 |
| 020 | `020-certificates` | CERT | II,VII,X | full | jobs(003) | **GATE:** completion+grading invariants; 016,019,006,013 |
| 021 | `021-notifications` | NOTIF | VII,XIII,XV | fast | jobs(003) | 003,006,007 |
| 022 | `022-discussions-messaging` | DISC | XII,XVIII | full | — | 011,008,021 |
| 023 | `023-calendar-scheduling` | CAL | VII,XV | fast | jobs(003) | 017,015,021 |
| 024 | `024-gamification` | GAM | II,XIV | fast | core-domain | 016,020 |
| 025 | `025-audit-logging` | AUD | II,IX,XIII | full | audit-contract(001) | 002 (early) |
| 026 | `026-data-lifecycle-retention` | RET | VI,IX | full | jobs(003) | 002,009,025 |
| 027 | `027-analytics-reporting` | ANL,OBS | IX,VII,XIII | full | — | 002,003,006 |
| 028 | `028-integrations-webhooks` | INTG | XVIII,VII,X | full | — | 001,003 |
| 029 | `029-billing-payments` | BILL | X,XII,XVIII | full | — | **GATE:** entitlement-port(015)+Idempotency; 006,008,015,028 |
| 030 | `030-web-experience` | UX-W,A11Y | XVI,XIX | full | ui-web,design-tokens | 005,011–024 |
| 031 | `031-admin-experience` | UX-A,A11Y | XVI,XIX | full | ui-web,design-tokens | 005,025,027,028,008 |
| 032 | `032-mobile-experience-offline` | UX-M,OFF | XVI,XIX | full | ui-native,design-tokens | 005,016,013 |
| 999 | `999-deferred-content-standards` | STD | — | — | — | deferred |

---

# Stage 0 — Bootstrap (setup prompts; `/speckit.plan`-style, no `/specify`)

## 000 — Monorepo & tooling
- `/speckit.plan` — "Scaffold a Turborepo + pnpm-workspaces monorepo (`apps/`, `packages/`). Strict TS 5.9 base `tsconfig` with every Article-XVII flag; ESLint + Prettier; Vitest 4; a `ci.yml` running `typecheck lint build`, `test:integration`, and `test:invariants:gate`; env/secrets convention; git hooks; `CONTRIBUTING.md` enforcing one-PR-per-feature. [+SUFFIX]"

## 001 — API platform
- `/speckit.plan` — "Bootstrap `apps/api` (NestJS 11) with the clean/hexagonal module template; global `ValidationPipe` (whitelist+forbidNonWhitelisted); a typed error model (machine-readable codes, correlation IDs, 403/409/422, no stack leaks); Pino + OpenTelemetry + Sentry; ConfigModule; a single shared Redis provider; health/readiness; `@nestjs/swagger` OpenAPI 3.1 with `@repo/api-client` generation; an Idempotency-Key interceptor (Redis dedup); pagination/filter/sort + response-envelope conventions; `/v1` versioning + min-supported-client check; a rate-limit/quota module (incl. unauthenticated endpoints); an audit-write contract (interceptor + `AuditRecord` port); and `@repo/shared-kernel` (base VOs, Result/Either, domain-event base, guard/decorator lib). [+SUFFIX]"

## 002 — Database foundation
- `/speckit.plan` — "Create `@repo/database` with Prisma 7 + `@prisma/adapter-pg` (schema at `packages/database/prisma/schema.prisma`). Schema conventions (ids, timestamps, soft-delete default); `prisma/migrations-extra/append_only.sql` with append-only triggers on `audit_log` and `consent_record` plus safety-delay CHECKs; read-replica routing; a base repository pattern; seed + idempotent demo-tenant fixtures; an ephemeral test-DB harness. [+SUFFIX]"

## 003 — Jobs & events foundation
- `/speckit.plan` — "Build the async backbone: a transactional outbox + dispatcher and domain-event bus; BullMQ queues on the shared Redis; a Postgres `FOR UPDATE SKIP LOCKED` durable picker; idempotency keys; retry/backoff/DLQ; missed-tick alarms; `@nestjs/schedule` wiring; and the deployable process units from §23 (`apps/worker` running worker/scheduler/webhook-consumer/search-indexer/analytics-ingestion modes). [+SUFFIX]"

## 004 — Design system (Lumen)
- `/speckit.plan` — "Implement the Lumen design system pixel-faithfully from `references/design-system.md` (source: `Lumen LMS.dc.html` + `support.js`). `@repo/design-tokens`: light/dark CSS-variable palette, fonts (Plus Jakarta Sans / Space Grotesk / JetBrains Mono), radii/shadows/spacing, and the motion system (`riseIn,popIn,growX,drawRing,blob,pulse,shimmer,slideL,frameIn`) honoring `prefers-reduced-motion`. `@repo/ui-web` (React) and `@repo/ui-native` (RN + NativeWind) component libraries (buttons, cards, nav, stat tiles, progress, tables, modals, toasts) + theming provider + a11y primitives (WCAG 2.1 AA / GIGW). [+SUFFIX]"

## 005 — Frontend foundation
- `/speckit.plan` — "Scaffold `apps/web` + `apps/admin` (React 19 + Vite, React Router v7, TanStack Query v5 over `@repo/api-client`, an auth-agnostic fetch/refresh interceptor + route guards, typed-error plumbing, light Zustand only where needed) and `apps/mobile` (bare RN New Arch, React Navigation v7, Metro monorepo + `node-linker=hoisted`, Fastlane skeleton). All consume `@repo/design-tokens` + `ui-*`; add i18n scaffolding (react-i18next) and the theme toggle. [+SUFFIX]"

---

# Stage 1+ — Features

## 006 — Tenancy & organizations  ·  TEN · IV,XII · full
- `/speckit.specify` — "Organizations (tenants) with settings, branding, departments/sub-units, and tenant-level policies; an organization admin can manage these and every record is isolated to exactly one organization. Implements TEN; satisfies Articles IV, XII."
- **Clarify:** tenant resolution (subdomain / header / org-picker); department depth (flat vs nested); which policies are tenant-configurable.
- `/speckit.plan` — "NestJS `tenants` module; `Tenant` aggregate + `TenantId` VO + departments; a tenant-scoped repository guard and explicit tenant context in the application layer (never inferred from the DB); Prisma models with tenant-aware indexes. Admin tenant/department CRUD screens. [+SUFFIX]"

## 007 — Internationalization & localization  ·  I18N · XV · fast
- `/speckit.specify` — "Users and content adapt to a chosen language and region: localized UI strings, dates shown in the user's timezone, and currency/number formatting. Default English + Hindi, extensible to regional languages. Implements I18N; satisfies Article XV."
- `/speckit.plan` — "Locale resolution at the boundary (header/profile); message catalogs shared by web/admin/mobile (react-i18next + `@repo/i18n`); store-UTC/render-local timezone policy and a shared currency/number formatter (INR default). Expose available-locales via the API. [+SUFFIX]"

## 008 — Auth, identity & authorization  ·  AUTH,SEC · V,X,XII · full
- `/speckit.specify` — "Account registration, login (with MFA), email verification, password reset, and sessions an owner can review and revoke ('sign out everywhere'). A layered role model (platform super-admin, organization owner, organization admin, instructor, learner) plus resource-scoped permissions (an instructor manages only their own courses; a learner sees only what they're enrolled in). No personal data or protected action is allowed without an authorized role. Implements AUTH, SEC; satisfies Articles V, X, XII."
- **Clarify:** MFA method(s) (TOTP/SMS/email-OTP); session model (refresh rotation, idle vs absolute expiry); exact role→permission matrix; impersonation policy (audited).
- `/speckit.plan` — "NestJS `auth` module: registration/login/verify/reset; JWT access + refresh with rotation, reuse-detection, and a server-side revocation + session/device registry; MFA. A canonical policy/ability layer in the application layer with resource-ownership checks and an **entitlement port** (default-allow) that billing later supplies. Guards/decorators; rate-limited public endpoints; login/register/reset screens + admin Access & Roles UI. Revocation triggered on password-reset and role-change. [+SUFFIX]"

## 009 — Consent & compliance (DPDP)  ·  CNS · VI,XVIII · full
- `/speckit.specify` — "An append-only consent ledger records what each person consented to, when, and on what basis; protected personal-data flows are denied when the required consent is absent; people can exercise data-subject rights (export their data, request erasure). Implements CNS; satisfies Articles VI, XVIII."
- **Clarify:** consent record shape (who/what/basis/timestamp/evidence/version); which flows are consent-gated; erasure approach (crypto-shred/pseudonymize to coexist with append-only audit); retention defaults.
- `/speckit.plan` — "`consent` module behind a `ConsentLedgerPort` (append-only store, enforced by the 002 trigger); a consent-gate guard returning 403 when consent is absent; data-subject-rights use-cases (`ExportSubjectData`, `RequestErasure`) implemented via crypto-shredding/pseudonymization (reconciling Art VI ↔ append-only); Zod at any external boundary. Consent capture/withdraw UI. [+SUFFIX]"

## 010 — Users & profiles  ·  USR · VI,XII · fast
- `/speckit.specify` — "User profiles (name, avatar, contact, preferences), organization admin user management, and invitations with role assignment. Personal-data capture honors the consent gate. Implements USR; satisfies Articles VI, XII."
- `/speckit.plan` — "`users` module; `User` aggregate + `EmailAddress` VO; profile + admin user-management + invitation use-cases; consent-gated PII fields. Profile + admin Users screens. [+SUFFIX]"

## 011 — Courses management  ·  CRS · II,XII,XIV · full
- `/speckit.specify` — "Instructors author courses (title, slug, description, metadata, curriculum structure) and move them through a draft→published lifecycle; a course cannot be published while required content is missing, and publishing announces the course. Implements CRS; satisfies Articles II, XII, XIV."
- **Clarify:** required-content rule for publish; slug/versioning policy; co-instructor permissions.
- `/speckit.plan` — "`courses` module; `Course` aggregate + `CourseSlug` VO; `CreateCourse`/`PublishCourse` use-cases enforcing the publish invariant; emits `CoursePublished` via the outbox; resource-scoped to the owning instructor. Course-builder authoring UI + owner views. [+SUFFIX]"

## 012 — Lessons & content  ·  LSN · II,XII · fast
- `/speckit.specify` — "Courses contain ordered modules and lessons made of content blocks (text, video, file, embed) with visibility/sequencing rules; an instructor can reorder and publish lessons. Implements LSN; satisfies Articles II, XII."
- `/speckit.plan` — "`lessons` module; `Lesson`/`Module` entities + `Duration` VO; ordering + sequencing rules; `PublishLesson` use-case; content blocks reference media from 013. Course-builder lesson editor UI. [+SUFFIX]"

## 013 — Files & media  ·  MED,SEC · VII,IX · full
- `/speckit.specify` — "Large assets (videos, PDFs, images, assignment uploads, exports) are uploaded, stored, and delivered securely and fast, never proxied through the API; uploaded files are scanned and only made available once clean. Implements MED, SEC; satisfies Articles VII, IX."
- **Clarify:** storage/CDN provider; AV/scan provider; size/type limits; whether video needs adaptive-bitrate/captions now (else `[NEEDS CLARIFICATION]` per §16).
- `/speckit.plan` — "`media` module behind `ObjectStoragePort` + CDN; signed upload/download URLs (no API proxying); magic-byte content-type verification; an async AV/malware scan job (BullMQ) with quarantine-until-clean; transcode/thumbnail jobs. Upload UI component in `@repo/ui-*`. [+SUFFIX]"

## 014 — Catalog & search  ·  SRCH · VII,XII · fast
- `/speckit.specify` — "Learners and admins find courses, lessons, users, and organizations through fast search and filters; indexing happens in the background and never slows the main request path. Implements SRCH; satisfies Articles VII, XII."
- `/speckit.plan` — "`search` module behind a `SearchPort` (dedicated search service adapter); asynchronous indexing driven by outbox events (course/lesson/user/tenant); admin filter endpoints. Search UI in web/admin. [+SUFFIX]"

## 015 — Enrollment & access  ·  ENR · II,IV,X · full
- `/speckit.specify` — "A learner enrolls in (or is enrolled into) a course and thereby gains access to its content; an enrollment belongs to exactly one organization; eligibility is checked at enroll time; repeated enroll requests are safe. Implements ENR; satisfies Articles II, IV, X."
- **Clarify:** self-enroll vs admin-enroll vs invite; capacity/eligibility rules; unenroll/transfer policy.
- `/speckit.plan` — "`enrollments` module; `Enrollment` aggregate; `EnrollUser` use-case enforcing the one-tenant invariant and consulting the **entitlement port** (008, default-allow); content access via the policy layer; Idempotency-Key on enroll; emits `LearnerEnrolled`. Catalog→enroll UI. [+SUFFIX]"

## 016 — Progress tracking  ·  PRG · II,III · full
- `/speckit.specify` — "As a learner completes lessons, the system records completion and computes course progress and completion status; progress can be resumed and viewed. Implements PRG; satisfies Articles II, III."
- **Clarify:** what counts as 'complete' per content type; completion-criteria formula; offline-capture expectation (couples with 032).
- `/speckit.plan` — "`progress` module; `RecordLessonCompletion`/`ComputeProgress` use-cases + `PercentageScore` VO + completion criteria; an offline-progress ingestion hook (idempotent) for 032. Learner progress UI + Grades view. [+SUFFIX]"

## 017 — Assessments & quizzes  ·  ASMT · II,XV · full
- `/speckit.specify` — "Instructors author assessments/quizzes with multiple question types, due dates (timezone-correct), and attempt rules; learners can take a timed assessment. Implements ASMT; satisfies Articles II, XV."
- **Clarify:** question types in scope; attempts/time-limit/shuffle rules; due-date timezone semantics (flag `DueDate` timezone as `[NEEDS CLARIFICATION]`).
- `/speckit.plan` — "`assessments` module; `Assessment`/`Question` entities + a timezone-aware `DueDate` VO; authoring + attempt-rule use-cases. Authoring admin UI + take-quiz UI (timer, navigator). [+SUFFIX]"

## 018 — Submissions  ·  SUB · II,X,XVIII · full
- `/speckit.specify` — "A learner submits an assessment (answers and/or uploaded files); a submission is captured once and cannot be graded before it exists; resubmission follows attempt rules; submitting is safe under retries. Implements SUB; satisfies Articles II, X, XVIII."
- **Clarify:** resubmission/late-submission policy; what's captured per question type; file-submission limits.
- `/speckit.plan` — "`submissions` module; `Submission` aggregate + lifecycle; `SubmitAssessment` use-case with Idempotency-Key and the no-grade-before-exists invariant; file answers via 013 (AV-gated); emits `SubmissionReceived`. Submission UI. [+SUFFIX]"

## 019 — Grading workflows  ·  GRD · II,VII,XII · full · ⛔ GATE
**Do not start until the invariant suite is green for 015–018.**
- `/speckit.specify` — "Submissions are graded automatically where possible and manually otherwise, through a review-and-finalize workflow; an instructor grades only their own courses; grading runs reliably at scale and a stuck job can be retried; finalized grades are visible to the learner. Implements GRD; satisfies Articles II, VII, XII."
- **Clarify:** auto-grading scope per question type; rubric/manual flow; finalize/publish-grade rules; regrade policy.
- `/speckit.plan` — "`grading` module; grading jobs (BullMQ fan-out, idempotent, retryable) + `Grade` aggregate; auto + manual + review + finalize use-cases; resource-scoped instructor-own-course; emits `GradeCalculated`; `POST /v1/grading/jobs/:id/retry`. Grading-queue admin UI + learner Grades. [+SUFFIX]"

## 020 — Certificates  ·  CERT · II,VII,X · full · ⛔ GATE
**Do not start until completion + grading invariants are green.**
- `/speckit.specify` — "When a learner meets a course's completion criteria, a verifiable certificate is issued; certificates can be viewed/downloaded, publicly verified, and revoked if issued in error. A certificate is never issued before criteria are met. Implements CERT; satisfies Articles II, VII, X."
- **Clarify:** completion criteria → issuance rule; certificate template/branding + languages; verification channel (public ID + QR, and/or DigiLocker via 028); revocation reasons.
- `/speckit.plan` — "`certificates` module; `Certificate` aggregate; an async generation job (PDF via 013) triggered on completion; cryptographic signing/hash + QR; emits `CertificateIssued`; a rate-limited, non-enumerable public verification endpoint; revocation state. Certificate view/download UI. [+SUFFIX]"

## 021 — Notifications  ·  NOTIF · VII,XIII,XV · fast
- `/speckit.specify` — "People receive timely, localized notifications (email, push, in-app) for the events that matter — enrollment, deadlines, grades, certificates, announcements — with per-user preferences; delivery is tracked and failures are handled, and undeliverable addresses are suppressed. Implements NOTIF; satisfies Articles VII, XIII, XV."
- `/speckit.plan` — "`notifications` module behind a single `NotifierPort` with per-channel adapters (email/push/in-app) and a delivery-status store; localized templates (Art XV); subscribes to outbox events (CoursePublished/LearnerEnrolled/GradeCalculated/CertificateIssued) — the sole event→notification owner; deliverability (bounce/complaint webhooks via 028, suppression list, DKIM/DMARC as infra). Notification center UI + mobile push. [+SUFFIX]"

## 022 — Discussions & messaging  ·  DISC · XII,XVIII · full
- `/speckit.specify` — "Each course has discussion threads/forums; people have an inbox for direct messages; instructors/admins post announcements. Content is organization- and course-scoped, role-aware, and moderatable. Implements DISC; satisfies Articles XII, XVIII."
- **Clarify:** threads vs flat Q&A; DM scope (peer-to-peer vs instructor-only); moderation/abuse policy; announcement targeting.
- `/speckit.plan` — "`discussions` module; `Thread`/`Post`/`Message`/`Announcement` aggregates; course/tenant-scoped, policy-gated; Zod-validated inbound content; notifications via 021. Discussions + Messages/Inbox UI (web/mobile) + Announcements composer. [+SUFFIX]"

## 023 — Calendar & scheduling  ·  CAL · VII,XV · fast
- `/speckit.specify` — "A unified calendar shows each person's deadlines, lessons, and events in their timezone, with reminders and an exportable feed. Implements CAL; satisfies Articles VII, XV."
- `/speckit.plan` — "`calendar` module aggregating assessment due-dates (017) and enrollment/course events (015); timezone-correct (Art XV); reminder jobs (003) → notifications (021); an authenticated ICS feed. Calendar UI. [+SUFFIX]"

## 024 — Gamification  ·  GAM · II,XIV · fast
- `/speckit.specify` — "Learners build streaks, earn badges/achievements for milestones (lessons completed, courses finished, certificates earned), and can see standings; rules are deterministic and fair. Implements GAM; satisfies Articles II, XIV."
- `/speckit.plan` — "`gamification` module reacting to outbox events (lesson-completed/course-completed/certificate-issued) to award streaks/badges/points idempotently; optional org-scoped leaderboard. Streak/badge UI on dashboards. [+SUFFIX]"

## 025 — Audit logging  ·  AUD · II,IX,XIII · full · (build early)
- `/speckit.specify` — "Every sensitive action (role/enrollment/grade changes, certificate issuance, consent updates, admin access, PII access) is recorded in a tamper-evident, append-only, hash-chained audit trail that admins can review without exposing personal data. Implements AUD; satisfies Articles II, IX, XIII."
- **Clarify:** auditable-action catalog; hash-chaining scheme; admin query filters; PII-redaction rules.
- `/speckit.plan` — "`audit` module realizing the 001 audit-write contract; append-only `audit_log` (002 trigger) with hash-chaining; an interceptor capturing `AuditRecord` on mutating paths (single source — not double-recorded via outbox); admin audit query/reporting UI with redaction. [+SUFFIX]"

## 026 — Data lifecycle & retention  ·  RET · VI,IX · full
- `/speckit.specify` — "Data has a defined lifecycle: soft-deletion, retention windows with scheduled purge, organization offboarding with a full export, and erasure that respects the append-only audit. Implements RET; satisfies Articles VI, IX."
- **Clarify:** retention windows per data class; purge cadence; offboarding export format; erasure ↔ audit reconciliation confirmation.
- `/speckit.plan` — "`retention` module; soft-delete conventions (002); retention/purge jobs via `SKIP LOCKED`; tenant offboarding export; erasure executed as crypto-shred/pseudonymize coordinated with 009/025. [+SUFFIX]"

## 027 — Analytics & reporting  ·  ANL,OBS · IX,VII,XIII · full
- `/speckit.specify` — "Admins and instructors see dashboards and reports — enrollment trends, completion, cohort analysis, role distribution, and platform health (jobs, cache, search, API latency) — and can export them; heavy reporting never impacts the transactional path. Implements ANL, OBS; satisfies Articles IX, VII, XIII."
- **Clarify:** core metric set per role; report export formats; real-time vs scheduled rollups; replica usage.
- `/speckit.plan` — "`analytics` module; reporting via raw SQL on a read replica; an analytics-event flush job + scheduled rollups; CSV/export jobs; an admin platform-health view fed by the Art-XIII operational signals. Instructor analytics + admin Overview/Reports UI. [+SUFFIX]"

## 028 — Integrations & webhooks  ·  INTG · XVIII,VII,X · full
- `/speckit.specify` — "The platform integrates with external systems: inbound webhooks (verified, replay-safe, idempotent), outbound webhooks with retries, the India-specific DigiLocker/CRS verification, and managed API keys. Implements INTG; satisfies Articles XVIII, VII, X."
- **Clarify:** which third parties first; DigiLocker/CRS verification method; webhook signature scheme; API-key scoping.
- `/speckit.plan` — "`integrations` module; inbound webhook handlers (Zod + signature + replay protection + idempotency); outbound webhook delivery with retry/DLQ; third-party clients behind ports; DigiLocker/CRS `DeathCert`-style verifier port for credential/identity flows; API-key management. Admin Integrations & Webhooks UI. [+SUFFIX]"

## 029 — Billing & payments  ·  BILL · X,XII,XVIII · full · ⛔ GATE
**Needs the entitlement port (015) and Idempotency-Key.**
- `/speckit.specify` — "Organizations/learners subscribe to plans or purchase courses; the system manages plans, subscriptions, invoices, and payments, gates paid content via entitlements, and reconciles provider events. Money operations are exactly-once. Implements BILL; satisfies Articles X, XII, XVIII."
- **Clarify:** payment provider (Razorpay/Stripe/etc.); plan model (per-seat/per-course/subscription); proration/refunds; tax/GST.
- `/speckit.plan` — "`billing` module; `Plan`/`Subscription`/`Invoice`/`Payment` aggregates; a payment-provider adapter; the billing-backed **entitlement-port implementation** consumed by 015 (paywall); provider webhooks via 028 (Zod, idempotent); INR/currency via 007; Idempotency-Key on all payment writes. Checkout/billing UI. [+SUFFIX]"

## 030 — Web experience (learner + teacher)  ·  UX-W,A11Y · XVI,XIX · full
- `/speckit.specify` — "The polished learner and instructor web app per the Lumen design: role dashboards/home (continue-learning, my courses, deadlines, announcements, streak), global navigation + search + notifications center, the course player, quiz-taking, certificates, calendar, and messages — calm, fast, accessible, light/dark. Implements UX-W; satisfies Articles XVI, XIX."
- **Clarify:** exact nav per role; empty/loading/error states; which surfaces are MVP.
- `/speckit.plan` — "`apps/web`: React 19 + Vite + React Router v7 + TanStack Query consuming `@repo/api-client` + `@repo/design-tokens` + `@repo/ui-web`; assemble dashboards/shell/player/assessment/certificates/calendar/messages over features 011–024; a11y (large text, screen-reader, reduced-motion) as acceptance criteria; Playwright + axe e2e across the learner & teacher journeys. [+SUFFIX]"

## 031 — Admin experience  ·  UX-A,A11Y · XVI,XIX · full
- `/speckit.specify` — "The internal admin console per the Lumen design: organization overview/KPIs, users, access & roles, audit & compliance, integrations & webhooks, reports, and platform health — role-gated, no PII leakage. Implements UX-A; satisfies Articles XVI, XIX."
- `/speckit.plan` — "`apps/admin`: React + Vite SPA consuming `@repo/api-client` + design system; assemble admin surfaces over 008/025/027/028; read-only audit views with redaction; role-gated routes; Playwright + axe e2e. [+SUFFIX]"

## 032 — Mobile experience & offline  ·  UX-M,OFF · XVI,XIX · full
- `/speckit.specify` — "The owner-facing mobile app per the Lumen design: home, course player, assessments, certificates, and push — plus offline learning: download lessons/video, capture progress offline, and sync on reconnect without losing or duplicating data. Implements UX-M, OFF; satisfies Articles XVI, XIX."
- **Clarify:** which content is downloadable; offline conflict-resolution policy; push provider (FCM/APNs).
- `/speckit.plan` — "`apps/mobile`: bare RN + NativeWind + React Navigation v7 + TanStack Query consuming `@repo/api-client` + `@repo/ui-native`; FCM/APNs push; offline content download via 013, offline progress capture queued and replayed against 016 with Idempotency-Key; Detox/Maestro e2e. [+SUFFIX]"

## 999 — Content standards (SCORM / xAPI / LTI)  ·  STD · deferred
- Deferred placeholder. Capture as explicit out-of-scope; revisit for institutional interoperability (deps 012,013,016). Flag in 012/013 plans as `[NEEDS CLARIFICATION]` pending arch §16 specifics.

---

## Rules to hold to
- **One PR per feature**, branch/title tagged with its ID. Don't batch.
- **Hard gates are real:** 019, 020, 029 wait on their named invariant suites — the line between
  "demoable" and "data corruption."
- **`test:invariants:gate`** (Art II) runs on every PR: tenant-one, no-grade-before-submission,
  no-cert-before-completion, append-only audit/consent, no-publish-without-content, deny-when-consent-
  absent.
- **CI is the unattended part;** keep the supervised `/speckit.clarify` (where used) + `/speckit.analyze` checkpoints.
- **Granularity:** if a `/plan` is too big to review, split the feature and renumber (e.g. 030 →
  learner-web + teacher-web; 019 → auto-grading + manual-grading).
- **Verify** `specify version` before a long run.

## Verification of this deliverable (before handing off)
- Coverage matrix: every architectural goal / module / entity / event / invariant / §16–§28 rule /
  Lumen screen maps to a feature **and** an Article.
- DAG: acyclic; event-emitters ⇒ 003; UI features ⇒ 004+005; tenant-scoped ⇒ 006; the 3 gates present.
- SpecKit-lint: `/specify` prompts carry zero tech tokens + numeric SC-###; `/plan` prompts have the
  9 Technical-Context fields, dual Constitution Check, one Project-Structure option, and the suffix.
- Dry run feature 008 through `/speckit.plan` on a fresh `specify init` repo with the DoD block.

## On approval, materialize
1. `.specify/memory/constitution.md` (full text of the 20 Articles + Governance + v1.0.0 metadata).
2. `scaffold/spec-template-dod-block.md` + patched `.specify/templates/spec-template.md`.
3. `references/{backend-stack,frontend-stack,design-system,architecture,capability-ids}.md`.
4. `docs/lumen-feature-roadmap.md` (this file) + `docs/speckit-runbook.md`.
5. `speckit-prompts/_templates/*` + `speckit-prompts/<id>/{specify.md,plan.md}` for 000–032 (each
   plan with the suffix inlined) + `999-deferred-content-standards.md`.
6. (Not the product itself — that is built by running the loop above, feature by feature.)
