# Implementation Plan: Help, Support & Onboarding

**Feature ID:** `054-help-support-onboarding`
**Inputs:** `speckit-prompts/054-help-support-onboarding/plan.md` · spec: `specs/054-help-support-onboarding/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

This slice adds a new backend module `apps/api/src/modules/support` (the help center, FAQ, support
tickets + admin queue, onboarding checklist, and feedback) plus thin presentation in `apps/web` (learner
help/support/onboarding) and `apps/admin` (support queue). It is a pure **producer** against the existing
notification surface (`NotificationsService`, 021/033) and audit port (`AuditRecordPort` via `AUDIT_RECORD`,
025), and derives onboarding state from already-built signals (`UserProfileRepository` 010,
`EnrollmentsService.isEnrolled` 015, `ProgressService.computeFor` 016) — it owns no delivery mechanics.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 SPAs for the web/admin UI.
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@nestjs/swagger`,
  `@repo/shared-kernel` (Clock/IdGenerator via `CLOCK`/`ID_GENERATOR`, `ForbiddenError`/`NotFoundError`,
  `AuditRecordPort` via `AUDIT_RECORD`), `@repo/jobs` (`appendToOutbox`); consumes the real
  `NotificationsService` (021/033), `PolicyService` + `Principal` + `JwtAuthGuard` (auth), the
  `IdempotencyInterceptor` + `RATE_LIMIT` guard (common), `UserProfileRepository`/member directory (010),
  `EnrollmentsService` (015), and `ProgressService` (016). Frontend: React 19 + Vite, React Router v7,
  TanStack Query v5, `@repo/api-client`, `@repo/ui-web` + `@repo/design-tokens`, `@repo/i18n`.
- **Storage:** PostgreSQL — new models `HelpCategory`, `HelpArticle`, `HelpArticleTranslation`,
  `FaqEntry`, `SupportTicket`, `TicketReply`, `OnboardingState`, `FeedbackItem` (+ enums
  `HelpArticleStatus`/`TicketCategory`/`TicketStatus`/`TicketAuthorRole`/`FeedbackKind`), all tenant-aware
  (Art. IV). Onboarding done-state is **computed on read** (no per-step table). Help search via `ILIKE`
  at launch (full-text/`tsvector` deferred). Audit reuses 025's `audit_log`; events reuse 003's
  `outbox_event` — no new audit/outbox tables.
- **Testing:** Vitest — unit (TicketStatus transition table; onboarding step derivation; locale fallback),
  integration (ticket open→assign→reply→status lifecycle; requester-vs-staff access; published-only
  article reads; idempotent submits; notify() + audit on staff actions; onboarding derivation from
  015/016), invariants-gate (ticket-transition guard — no silent re-open of `closed`; cross-tenant
  isolation across articles/tickets/queue/feedback). Contract coverage via the shared OpenAPI emit.
- **Target Platform:** api (NestJS `modules/support`) + web SPA (`apps/web`) + admin SPA (`apps/admin`).
- **Project Type:** SpecKit "Web application" structure; 4-app monorepo extension — touches `apps/api`,
  `apps/web`, `apps/admin` (no `apps/worker`, no `apps/mobile`).
- **Performance Goals:** help search p95 < 400ms; ticket open / reply acknowledged p95 < 300ms; queue
  list p95 < 500ms up to ~100k tickets/org (paged, indexed); onboarding checklist read p95 < 300ms
  (three indexed lookups). Help search is on the request path but bounded by indexed `ILIKE` + pagination.
- **Constraints:** tenant isolation (IV) on every query; resource-scoped authz in the application layer
  (V) — requester-owns-ticket vs staff-queue, help-author staff-only, feedback-list staff-only;
  domain-enforced ticket lifecycle invariant (II); typed errors 403 (forbidden) / 404 (not found) / 409
  (invalid transition / not-publishable / not-complete) / 422 (validation); `Idempotency-Key` on the
  non-idempotent learner POSTs (open ticket, reply, feedback) (X); rate-limited public-facing submits
  (V/FR-013); pagination/filter/sort + `/v1` (X); locale resolved at the boundary with `en` fallback,
  timestamps UTC (XV); signed-in-members-only help (FR-015); text-only tickets (FR-016). No net-new
  protected-PII capture beyond self-authored text, so no extra consent gate (D12).
- **Scale/Scope:** orgs up to ~100k members; help libraries of low-hundreds of articles; ticket volumes
  into the tens-of-thousands per org over time (paged queue); onboarding read per learner per home visit.

## Constitution Check

- [x] **Gate 1 (pre-research):** no violations. Business rules live in the domain (TicketStatus
  transition table, onboarding derivation, published-only visibility — Art. II); use cases are pure (no
  HTTP/SQL/Redis in the application services — Art. III/XII), infra behind Prisma repos + the existing
  notification/audit/outbox ports; every query carries `tenant_id` with tenant-aware indexes (Art. IV);
  resource-scoped authz in the application layer via `SupportPolicy` over `PolicyService` (Art. V);
  notifications via the single `NotificationsService` surface and `TicketUpdated` via the single-owner
  outbox (Art. VII/XIV); Prisma for CRUD/tx, `ILIKE` for the hot search read, soft-delete default,
  append-only audit reused (Art. IX); typed errors + `Idempotency-Key` + pagination + `/v1` (Art. X);
  contract-first OpenAPI + regenerated client (Art. XI); strict TS no `any` (Art. XVII); boundary
  validation via `ValidationPipe` whitelist (Art. XVIII); frontend is React 19 + Vite with TanStack
  Query owning server state over the generated client + design system + i18n + a11y (Art. XVI/XIX).
- [x] **Gate 2 (post-design):** re-checked. The ticket-lifecycle safety invariant (no silent re-open of
  `closed`, FR-009) and cross-tenant isolation are covered by `support.invariant.test.ts` and join the
  `test:invariants:gate`. Deviations (single module owning four aggregates; `ILIKE` not full-text;
  onboarding derived-not-stored; direct `notify()` plus a forward-compatibility outbox event; reusing
  `org_admin` as the staff predicate; the as-built web/admin transport mirroring 030/031's thin
  api-hooks) are scope reductions / documented choices recorded in Complexity Tracking — none is a
  constitution violation.

## Design notes

- **data-model.md:** nine new tenant-scoped tables + five enums. `HelpArticle` (status flag, published-
  only on read) with per-locale `HelpArticleTranslation` (+ `en` fallback); `FaqEntry`; `SupportTicket`
  (lifecycle `new/open/pending/resolved/closed`, optional `assigneeId`, `lastActivityAt`) + chronological
  immutable `TicketReply`; `OnboardingState` (only `dismissedAt` persisted; steps derived); `FeedbackItem`
  (no assignee/status). Invariants: tenant isolation, requester-scoped ticket access, sensible status
  transitions (invariant-gated), reader-sees-only-published, chronological thread, feedback fire-and-
  forget, onboarding done-state derived. Event `TicketUpdated` via the reused 003 outbox. One migration
  adds the tables; no new audit/outbox tables; soft-delete default.
- **contracts/:** REST under `/v1` — `help` (reader search/read/category/FAQ + staff author/publish),
  `support` (open/mine/read/reply tickets; queue list/assign/status), `onboarding` (read checklist,
  dismiss), `feedback` (submit, staff list). Typed errors 403/404/409/422; `Idempotency-Key` on open-
  ticket, reply, feedback; rate-limited submits. OpenAPI 3.1; `@repo/api-client` regenerated. Internal
  contracts: `NotificationsService.notify`, `AuditRecordPort.record`, `appendToOutbox(TicketUpdated)`,
  and in-process reads of 010/015/016 for onboarding.
- **application:** services in `modules/support/application` — `HelpService` (search/read/author/publish,
  locale fallback), `TicketsService` (open/reply/list-mine/read; queue list/assign/status — validates the
  transition VO, calls `notify()` + audit + outbox in a tx), `OnboardingService` (derive checklist from
  010/015/016, dismiss), `FeedbackService` (submit/list). A thin `SupportPolicy` composes `PolicyService`
  for requester-owns vs staff. No HTTP/SQL/cache in the services.
- **infrastructure:** Prisma repositories implementing domain ports (`HelpArticleRepository`,
  `TicketRepository`, `FeedbackRepository`, `OnboardingStateRepository`); a `SupportNotifier` adapter
  wrapping the real `NotificationsService`; staff writes wrap the row mutation + `AuditRecordPort.record`
  + `appendToOutbox` in one Prisma transaction. `ILIKE` keyword search over translation title/body.
- **presentation:** thin controllers under `JwtAuthGuard` (`help`/`support`/`onboarding`/`feedback`
  tags); `Principal` supplies tenant + actor; DTOs validated by `ValidationPipe` (whitelist);
  `Idempotency-Key` honored on the three learner POSTs via the existing `IdempotencyInterceptor`;
  submits behind the `RATE_LIMIT` guard.
- **frontend:** `apps/web` — Help Center (search, category browse, article read, FAQ), Support (open
  ticket, my-tickets, thread + reply), onboarding checklist card on Home, feedback control; `apps/admin`
  — Support queue (filter status/category/assignee, assign, change status, reply) + read-only feedback
  list. TanStack Query owns server state over `@repo/api-client`; `@repo/ui-web` + `@repo/design-tokens`
  only; `@repo/i18n` localized (en/hi), timezone-correct, light/dark, `prefers-reduced-motion`, WCAG 2.1
  AA. Backend remains the sole enforcement authority; UI role/tenant gating is advisory.
- **observability:** ticket writes, queue reads, help search, and onboarding reads inherit the platform
  correlation-ID Pino logging + OTel spans (HTTP/DB). SLO signals: help-search latency, ticket-open/
  reply latency, queue-list latency, and notification-delivery failures (delegated to 033's surface).
  Audit records and `TicketUpdated` carry ids only — no PII.
- **quickstart.md:** search help → open a ticket (idempotent) → triage in the queue (assign/reply/
  status) with audit + notify → requester re-opens → onboarding self-completes and dismisses → feedback;
  plus the negative (403/404/409) and cross-tenant-isolation paths.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| One `support` module owns four aggregates (help, tickets, onboarding, feedback) | They share tenant scope, the same `PolicyService`/audit/notify deps, and the same learner/admin surfaces; one module keeps wiring cohesive (mirrors `users`' multi-service module) | Four top-level modules add boilerplate with no isolation benefit; each aggregate is still its own file/service |
| Help search via `ILIKE`, not full-text/`tsvector` | Low-hundreds of articles per org fit an indexed `ILIKE` within the p95 budget; keeps the slice DB-only with no search-index infra | A `tsvector`/search index is real infra to operate; deferred (added later via `migrations-extra` raw SQL, Art. IX) until reader volume demands it |
| Onboarding step done-state computed on read; no per-step completion table | Steps are a fixed default derived from already-recorded actions (Clarification); computing on read keeps the checklist always-consistent with 010/015/016 with no producer wiring/backfill (mirrors 016) | A persisted per-step table needs producers to write into it and a backfill; no consumer needs persisted step rows yet |
| Direct `NotificationsService.notify()` **plus** a `TicketUpdated` outbox event | `notify()` is the single delivery surface the codebase already exposes and that `users` already calls — in-app delivery must work today; the outbox event is forward-compat surface for 033's subscriber to later own delivery | Outbox-only would mean no notification until 033's subscriber lands; notify-only would leave nothing for 033 to adopt without changing this feature |
| Staff predicate reuses `PolicyService` `atLeast('org_admin')` (no new role) | Avoids touching the anchored role model now; org_admins can triage at launch | A non-admin `support_agent` capability is a documented follow-up (D6); adding a role/grant now expands the auth surface beyond this slice |
| Web/admin bind to thin typed view interfaces over the auth transport (as-built, per 030/031) where the generated client lags | Consistent with the as-built 030/031 deviation; the generated `@repo/api-client` remains the no-hand-written-types target and is regenerated from the OpenAPI doc | Blocking UI on full client generation would stall the slice; reconciled when the client adds the support reads |
| Text-only tickets/replies; no attachments (Clarification) | Avoids the malware-scan/quota/PII-in-uploads surface; fail-closed for unscanned learner uploads incl. minors | Attachments now would pull in scanning + storage-scoping infra out of this slice's scope (FR-016) |
| Help center signed-in-members-only; no public surface (Clarification) | Help content is tenant-authored/tenant-scoped; an anonymous reader has no tenant to scope to (fail-closed, FR-015) | A public surface needs a separately-authored public content set; deferred (D2) |
| Feedback is a separate read-only list; no SLA (Clarification) | Keeps the actionable ticket queue uncluttered; feedback is fire-and-forget (FR-018) | Feedback-as-ticket-category would imply an owner/lifecycle the spec explicitly excludes; SLA deferred until volume data exists |
