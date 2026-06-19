# Tasks: Help, Support & Onboarding

**Feature ID:** `054-help-support-onboarding` · plan: `specs/054-help-support-onboarding/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/support` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `support.tokens.ts` (`HELP_ARTICLE_REPOSITORY`,
  `TICKET_REPOSITORY`, `FEEDBACK_REPOSITORY`, `ONBOARDING_STATE_REPOSITORY`, `SUPPORT_NOTIFIER`); add
  the `support` config (`ONBOARDING_STEPS` fixed ordered constant) in `support.config.ts`. [SUPPORT]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `HelpCategory`, `HelpArticle`, `HelpArticleTranslation`,
  `FaqEntry`, `SupportTicket`, `TicketReply`, `OnboardingState`, `FeedbackItem` + enums
  `HelpArticleStatus`, `TicketCategory`, `TicketStatus`, `TicketAuthorRole`, `FeedbackKind` in
  `packages/database/prisma/schema.prisma` (tenant-aware indexes + uniques per data-model.md; soft-delete
  on mutable tables; `ticket_reply`/`feedback_item` append-only); one migration adds the nine tables +
  five enums (no audit/outbox table changes); update the test-harness TRUNCATE list. [SUPPORT]
- [ ] T011 [test] Schema/invariant test: tenant-scoped uniques (`[tenantId, slug]` article/category,
  `[articleId, locale]` translation, `[tenantId, learnerId]` onboarding) enforce; cross-tenant reads
  return 0 rows across articles/tickets/queue/feedback — `support.invariant.test.ts`. [SUPPORT]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `TicketStatus` value object + transition table (`new→open`, `new→closed`,
  `open→pending`, `open→resolved`, `pending→open`, `pending→resolved`, `resolved→closed`,
  `resolved→open`, staff `closed→open`); `assertTransition(from, to)` raising
  `InvalidTicketTransitionError` (409) on any other move in
  `apps/api/src/modules/support/domain/ticket-status.ts`. [SUPPORT]
- [ ] T021 [test] Unit: every allowed transition passes; every disallowed move (esp. silent
  `closed→*` except staff re-open) raises `InvalidTicketTransitionError` —
  `apps/api/src/modules/support/domain/ticket-status.test.ts`. [SUPPORT]
- [ ] T022 [domain] [P] `TicketCategory` / `FeedbackKind` closed-enum guards and `Locale` (`en`|`hi`,
  with `en` fallback selector) value object in
  `apps/api/src/modules/support/domain/value-objects.ts`. [SUPPORT]
- [ ] T023 [test] [P] Unit: enum guards reject unknown values; `Locale.resolve` falls back to `en` when
  the requested translation is absent —
  `apps/api/src/modules/support/domain/value-objects.test.ts`. [SUPPORT]
- [ ] T024 [domain] [P] `ONBOARDING_STEPS` ordered constant + `OnboardingStep` (`{ key, done }`) and
  `deriveChecklist(signals)` pure helper (`complete` = all-steps-done) in
  `apps/api/src/modules/support/domain/onboarding.ts`. [SUPPORT]
- [ ] T025 [test] [P] Unit: step derivation maps profile/enrollment/lesson signals to `done` flags in
  fixed order; `complete` true only when all done —
  `apps/api/src/modules/support/domain/onboarding.test.ts`. [SUPPORT]
- [ ] T026 [domain] [P] Domain ports (`HelpArticleRepository`, `TicketRepository`, `FeedbackRepository`,
  `OnboardingStateRepository`, `SupportNotifierPort`) + typed errors `TicketForbiddenError` (403),
  `ArticleNotFoundError` (404), `ArticleNotPublishableError` (409), `ChecklistNotComplete` (409) in
  `apps/api/src/modules/support/domain/ports.ts` + `errors.ts`. [SUPPORT]
- [ ] T027 [test] [P] Unit: each typed error carries its machine-readable code + HTTP status —
  `apps/api/src/modules/support/domain/errors.test.ts`. [SUPPORT]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `HelpService` (search via repo keyword query, read-one published-only, list categories,
  list FAQs — all locale-resolved with `en` fallback; staff author/patch/publish/unpublish with
  `ArticleNotPublishableError` when no primary-language translation, audit on publish/unpublish) in
  `apps/api/src/modules/support/application/help.service.ts`; Clock + IdGenerator injected. [SUPPORT]
- [ ] T031 [test] Use-case unit: reader sees only published; locale fallback; publish without `en`
  translation rejected; publish/unpublish records audit (mocked port) —
  `apps/api/src/modules/support/application/help.service.test.ts`. [SUPPORT]
- [ ] T032 [app] `TicketsService` (open ticket owned by requester; list-mine; read-thread with
  requester-vs-staff access via `SupportPolicy`; reply — validates `TicketStatus` transition, calls
  notifier + audit + outbox in one tx for staff actions; requester reply re-opens `resolved`; queue
  list filtered status/category/assignee; assign; change-status) in
  `apps/api/src/modules/support/application/tickets.service.ts`; Clock + IdGenerator injected. [SUPPORT]
- [ ] T033 [test] Use-case unit: requester-vs-staff access (`TicketForbiddenError`); invalid transition
  raises; staff reply/assign/status trigger notify + audit + outbox (mocked ports); requester reply
  re-opens resolved — `apps/api/src/modules/support/application/tickets.service.test.ts`. [SUPPORT]
- [ ] T034 [app] [P] `OnboardingService` (`getChecklist` derives steps from `UserProfileRepository`
  (010), `EnrollmentsService` (015), `ProgressService.computeFor` (016) + `OnboardingState.dismissedAt`;
  `dismiss` allowed only when `complete`, else `ChecklistNotComplete`) in
  `apps/api/src/modules/support/application/onboarding.service.ts`. [SUPPORT]
- [ ] T035 [test] [P] Use-case unit: checklist derived from injected 010/015/016 signals; dismiss of an
  incomplete checklist raises `ChecklistNotComplete`; dismiss when complete persists `dismissedAt` —
  `apps/api/src/modules/support/application/onboarding.service.test.ts`. [SUPPORT]
- [ ] T036 [app] [P] `FeedbackService` (submit fire-and-forget item; staff list paged/filtered by kind)
  in `apps/api/src/modules/support/application/feedback.service.ts`; Clock + IdGenerator injected. [SUPPORT]
- [ ] T037 [test] [P] Use-case unit: submit records item with author/tenant; staff list filters by kind;
  feedback carries no assignee/status — `apps/api/src/modules/support/application/feedback.service.test.ts`. [SUPPORT]
- [ ] T038 [app] `SupportPolicy` composing `PolicyService` — `canViewOwnTicket(actor, ticket)`
  (`requesterId == actor.accountId`) and `canStaff(actor)` (`atLeast('org_admin')`) in
  `apps/api/src/modules/support/application/support.policy.ts`. [SUPPORT]
- [ ] T039 [test] Unit: requester passes own-ticket, fails foreign; staff passes queue, non-staff fails —
  `apps/api/src/modules/support/application/support.policy.test.ts`. [SUPPORT]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaHelpArticleRepository` (tenant-scoped `ILIKE` keyword search over translation
  title/body, published + non-deleted only; read-one; categories; FAQs; author CRUD + translations;
  publish/unpublish flipping `status`/`publishedAt`) in
  `apps/api/src/modules/support/infrastructure/prisma-help-article.repository.ts`. [SUPPORT]
- [ ] T041 [test] Integration against local Postgres: `ILIKE` search returns only published matches in
  the tenant; locale fallback to `en`; drafts/foreign-tenant invisible —
  `apps/api/src/modules/support/support.integration.test.ts` (help reads). [SUPPORT]
- [ ] T042 [infra] `PrismaTicketRepository` (open; list-mine; read + chronological replies; queue
  paged/filtered; assign; status — staff writes wrap row mutation + `AuditRecordPort.record` +
  `appendToOutbox(TicketUpdated)` in one Prisma tx; `lastActivityAt` bump) in
  `apps/api/src/modules/support/infrastructure/prisma-ticket.repository.ts`. [SUPPORT]
- [ ] T043 [test] Integration: open→assign→reply→status lifecycle; chronological thread; queue
  filters; `TicketUpdated` appended + audit written once per staff action; cross-tenant queue empty —
  `apps/api/src/modules/support/support.integration.test.ts` (ticket lifecycle). [SUPPORT]
- [ ] T044 [infra] [P] `PrismaOnboardingStateRepository` (`findByLearner`, upsert `dismissedAt`) and
  `PrismaFeedbackRepository` (insert; staff list paged/filtered by kind) in
  `apps/api/src/modules/support/infrastructure/prisma-onboarding-state.repository.ts` +
  `prisma-feedback.repository.ts`. [SUPPORT]
- [ ] T045 [test] [P] Integration: onboarding dismiss persists once per (tenant, learner); feedback
  insert + staff list tenant-scoped, never in queue —
  `apps/api/src/modules/support/support.integration.test.ts` (onboarding + feedback). [SUPPORT]
- [ ] T046 [infra] [P] `SupportNotifier` adapter wrapping the real `NotificationsService.notify`
  (ticket reply/assigned/status → recipient = requester; ids-only payload, no PII) in
  `apps/api/src/modules/support/infrastructure/support-notifier.ts`. [SUPPORT]
- [ ] T047 [test] [P] Integration: notifier maps each `changeKind` to a `notify()` call targeting the
  requester — `apps/api/src/modules/support/support.integration.test.ts` (notify). [SUPPORT]

## Phase 6 — Presentation
- [ ] T050 [api] `HelpController` under `JwtAuthGuard`: `GET /v1/help/articles` (search/paged),
  `GET /v1/help/articles/:idOrSlug`, `GET /v1/help/categories`, `GET /v1/help/faqs`, staff
  `POST/PATCH /v1/help/articles`, `POST .../publish`, `POST .../unpublish` (+ category/FAQ author
  routes); `Idempotency-Key` on `POST articles`; locale resolved at boundary; OpenAPI tag `help` in
  `apps/api/src/modules/support/presentation/help.controller.ts`. [SUPPORT]
- [ ] T051 [test] Contract/e2e: reader gets published-only `200`/empty-state; foreign/draft article
  `404`; non-staff author `403`; publish without `en` `409` — driven via the OpenAPI emit + integration
  — `apps/api/src/modules/support/support.integration.test.ts` (help routes). [SUPPORT]
- [ ] T052 [api] `SupportController` under `JwtAuthGuard`: `POST /v1/support/tickets` (Idempotency-Key,
  rate-limited), `GET /v1/support/tickets/mine`, `GET /v1/support/tickets/:id`,
  `POST /v1/support/tickets/:id/replies` (Idempotency-Key, rate-limited),
  `GET /v1/support/queue`, `POST .../assign`, `POST .../status` (Idempotency-Key); DTOs whitelist-
  validated; principal supplies tenant + actor; OpenAPI tag `support` in
  `apps/api/src/modules/support/presentation/support.controller.ts`. [SUPPORT]
- [ ] T053 [test] Contract/e2e: idempotent ticket-open replay returns original body; non-staff queue
  `403`; foreign-ticket read `403`; invalid status transition `409` —
  `apps/api/src/modules/support/support.integration.test.ts` (support routes). [SUPPORT]
- [ ] T054 [api] [P] `OnboardingController` (`GET /v1/onboarding/checklist`,
  `POST /v1/onboarding/checklist/dismiss` → 204) and `FeedbackController`
  (`POST /v1/feedback` Idempotency-Key + rate-limited, `GET /v1/feedback` staff) under `JwtAuthGuard`;
  OpenAPI tags `onboarding`/`feedback` in
  `apps/api/src/modules/support/presentation/onboarding.controller.ts` + `feedback.controller.ts`. [SUPPORT]
- [ ] T055 [test] [P] Contract/e2e: dismiss incomplete checklist `409`; feedback submit `201` +
  appears in staff list only; non-staff feedback list `403` —
  `apps/api/src/modules/support/support.integration.test.ts` (onboarding + feedback routes). [SUPPORT]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `SupportModule` imports `AuthModule`, `UsersModule` (010 directory + profile),
  `EnrollmentsModule` (015), `ProgressModule` (016), notifications + jobs/outbox + audit providers;
  provides the four services + `SupportPolicy` + `SupportNotifier`; binds `HELP_ARTICLE_REPOSITORY`,
  `TICKET_REPOSITORY`, `FEEDBACK_REPOSITORY`, `ONBOARDING_STATE_REPOSITORY`, `SUPPORT_NOTIFIER`;
  registers the four controllers; register `SupportModule` in `AppModule`. [SUPPORT]

## Phase 8 — Frontend
- [ ] T070 [ui] `apps/web` Help Center: search + category browse + article read + FAQ views, TanStack
  Query hooks over `@repo/api-client` (thin typed view interface where the generated client lags),
  `@repo/ui-web` + `@repo/design-tokens`, `@repo/i18n` (en/hi), light/dark, `prefers-reduced-motion`,
  WCAG 2.1 AA — `apps/web/src/features/help/`. [SUPPORT]
- [ ] T071 [test] [P] Component test: search renders results + empty state; article read renders
  localized body — `apps/web/src/features/help/help.test.tsx`. [SUPPORT]
- [ ] T072 [ui] `apps/web` Support: open-ticket form (Idempotency-Key), my-tickets list, ticket thread +
  reply; TanStack Query mutations/queries over `@repo/api-client` —
  `apps/web/src/features/support/`. [SUPPORT]
- [ ] T073 [test] [P] Component test: open-ticket submits once; thread renders chronological replies +
  status — `apps/web/src/features/support/support.test.tsx`. [SUPPORT]
- [ ] T074 [ui] [P] `apps/web` onboarding checklist card on Home (derived steps, dismiss when complete)
  + feedback control — `apps/web/src/features/onboarding/` + `feedback/`. [SUPPORT]
- [ ] T075 [test] [P] Component test: checklist reflects `done` steps + disables dismiss until complete;
  feedback submits — `apps/web/src/features/onboarding/onboarding.test.tsx`. [SUPPORT]
- [ ] T076 [ui] `apps/admin` Support queue: filter status/category/assignee, assign, change status,
  reply + read-only feedback list; TanStack Query over `@repo/api-client` —
  `apps/admin/src/features/support/`. [SUPPORT]
- [ ] T077 [test] [P] Component test: queue filters + assign/status/reply actions; feedback list is
  read-only — `apps/admin/src/features/support/support-queue.test.tsx`. [SUPPORT]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 TICKET-TRANSITION-GUARD: a `closed` ticket is never silently re-opened by an unrelated
  action; only defined transitions succeed, all others raise `InvalidTicketTransitionError` (409) —
  `support.invariant.test.ts`.
- [ ] INV-2 TENANT-ISOLATION: articles, tickets, queue, feedback, and onboarding never cross
  organizations — a read/write under a different tenant sees 0 rows (Art. IV; SC-003).
- [ ] INV-3 REQUESTER-SCOPED-TICKET-ACCESS: a non-staff actor reading/replying to a ticket they did not
  open is refused (`TicketForbiddenError`, 403); only the requester or staff may access it.
- [ ] INV-4 READER-SEES-ONLY-PUBLISHED: reader article/FAQ queries always filter
  `status = 'published'` / `published = true` and `deletedAt IS NULL`; drafts are never returned.
- [ ] INV-5 ONBOARDING-DONE-IS-DERIVED: step completion is computed on read from existing signals; the
  client cannot mark a step done — only `dismissedAt` is writable, and only once `complete`.
