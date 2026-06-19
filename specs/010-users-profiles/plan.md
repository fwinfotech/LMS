# Implementation Plan: Users & Profiles

**Feature ID:** `010-users-profiles`
**Inputs:** `speckit-prompts/010-users-profiles/plan.md` · spec: `specs/010-users-profiles/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 for the web/admin profile and
  people-management screens.
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis (idempotency dedup),
  @nestjs/swagger; TanStack Query v5, React Router v7, @repo/ui-web, @repo/design-tokens, @repo/i18n;
  @repo/shared-kernel (base VOs, errors, guards). Consumes **008** auth/policy/account service, **009**
  consent ledger + subject-data registry, **006** tenant context, **007** locale/timezone, **021**
  notifier (or acceptance-token fallback), **013** media for avatars (deferred — avatar is a URL).
- **Storage:** PostgreSQL — Prisma models `UserProfile` (one-per-account, preferences folded in) and
  `Invitation`; member identity/role/status read from 008's `Account`. Tenant-aware indexes
  (`tenant_id`; `tenant_id` + email and `tenant_id` + status on invitations); partial-unique index
  `(tenant_id, email) WHERE pending` enforces one live pending invitation. No raw SQL required (Prisma
  pagination sufficed at scope).
- **Testing:** Vitest — unit (Invitation lifecycle state machine, profile field validators), integration
  (Prisma repos, tenant-scoped people list/search, consent-gated phone write, invite/accept/revoke,
  duplicate-invite dedup), invariant (tenant isolation + consent-absent denial in
  `test:invariants:gate`). 10 unit + 10 integration + 3 invariant.
- **Target Platform:** api (NestJS) + web/admin SPA screens (UI delegated to 030/031). No worker mode
  owned here (invite notifications delegated to 021).
- **Project Type:** SpecKit Web-application option (backend `apps/api` + frontend `apps/web`/`apps/admin`)
  within the 4-app monorepo; this feature ships api + web/admin, no mobile dir.
- **Performance Goals:** p95 profile read ≤ 200 ms, p95 profile save ≤ 400 ms, p95 people-list/search
  ≤ 300 ms at 5,000 members/org.
- **Constraints:** tenant isolation (IV) — explicit tenant context in the application layer, never
  inferred from the DB; consent gate (VI) — every PII (contact) field write checks the consent ledger and
  returns a typed consent-required error when absent; append-only hash-chained audit (II/IX) for
  role/status/invitation changes; pagination/filter/sort + `/v1` on the people collection;
  rank-bounded role assignment (no privilege escalation).
- **Scale/Scope:** thousands of members per organization, up to ~5,000 in a single org; modest write
  volume; invitation fan-out bounded by admin actions.

## Constitution Check

- [x] **Gate 1 (pre-research):** `users` module organized by capability, ports-and-adapters, inward
  dependencies (XII); domain layer imports no NestJS/Prisma/Redis/HTTP (XII, III); every PII (contact)
  write passes the 009 consent gate (VI); all `UserProfile`/`Invitation` rows carry `tenant_id` and are
  tenant-filtered with no cross-tenant path (IV); profile and admin actions are RBAC + resource-scoped in
  the application layer, reusing 008 policies (V); sensitive people-management actions write append-only,
  hash-chained `AuditRecord`s (II/IX); routes under `/v1`, collection paginated (X); OpenAPI 3.1 is the
  contract (XI); strict TS, no `any` (XVII); Zod/ValidationPipe guard payloads (XVIII). No new safety
  invariant owned; the tenant-isolation and consent-absent-denial invariants are exercised.
- [x] **Gate 2 (post-design):** re-checked. One documented deviation: invitations are token-based with the
  accept token returned to the admin (notifier 021 not yet wired); preferences folded into `UserProfile`
  rather than a separate `UserPreferences` table. Both recorded in Complexity Tracking.

## Design notes

- **data-model.md:** `UserProfile` aggregate (display name, avatar URL, phone, locale, timezone,
  notification flags, `tenant_id`, `account_id` unique); contact `phone` is the consent-gated PII field
  (purpose `contact_details`). `Invitation` aggregate with state machine
  (pending → accepted | revoked | expired), 7-day validity window, issuer, target role, sha256 token hash.
  Invariants: member belongs to exactly one org; one live pending invitation per (tenant, email); accept
  only while pending and within window; invited/changed role rank-bounded by the actor. Emits
  `MemberInvited`, `InvitationAccepted`, `InvitationRevoked`. Role/status changes delegated to 008
  (`MemberRoleChanged`/status events owned there).
- **contracts/:** REST under `/v1` in OpenAPI 3.1 — `GET/PUT /v1/me/profile`,
  `GET/PUT /v1/me/preferences`, `POST /v1/invitations`, `POST /v1/invitations/accept` (public),
  `POST /v1/invitations/:id/revoke`, `GET /v1/users`, `GET /v1/users/:id`, `PATCH /v1/users/:id/role`,
  `PATCH /v1/users/:id/status`. Typed errors: 403 consent-required / not-allowed / role-above-rank,
  409 invalid-invitation-transition (not-pending / expired) / duplicate-email, 422 validation.
- **application:** use cases — `ProfileService` (GetMyProfile, UpdateMyProfile consent-gated,
  UpdateMyPreferences), `InvitationsService` (invite, accept, revoke), `MembersService` (list, get,
  changeRole, setStatus). Each validates preconditions, calls repositories/ports through interfaces, and
  emits audit records; no HTTP/SQL/Redis inside.
- **infrastructure:** Prisma repos implementing domain ports (`PrismaUserProfileRepository`,
  invitation repository, `PrismaMemberQueryRepository`); `NotifierPort` adapter (acceptance-token
  fallback) for invite delivery; `UserProfilePiiAdapter` registered with 009's subject-data registry so
  erasure scrubs profile PII and export includes it.
- **presentation:** thin controllers; DTOs validated by global ValidationPipe; guards = JWT auth (008) +
  policy checks in the application layer enforcing "self for profile, admin for people-management"; public
  rate-limited accept and invite endpoints.
- **frontend:** apps/web member Profile + Preferences screens with explicit consent-required handling that
  names the missing permission; apps/admin Users list (paged/searchable/filterable, tenant-scoped) +
  member detail with role/status controls and invite composer — via TanStack Query over `@repo/api-client`
  (delegated to 030/031).
- **observability:** spans on profile/invite/people-search paths; Pino logs with correlation IDs and zero
  PII leakage; metrics for invite issued/accepted and consent-denied PII-write counts.
- **quickstart.md:** seed a demo tenant + admin, invite a learner, accept the invite, edit the new
  member's profile (consent-gated phone refused then allowed), change the member's role, view the people
  list — end-to-end against running api.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Invite uses a token returned to the admin (no email delivery) | Notifier (021) not yet wired at build time | Blocking on 021 would stall the slice; token fallback keeps accept end-to-end testable |
| Preferences folded into `UserProfile` (no separate `UserPreferences` table) | Preferences are 1:1 with the profile and edited together | A separate table adds a join and a second write path with no behavioral gain at this scope |
| Avatar is a plain URL, not a media-backed object key | Media (013) not yet available | Inline blob storage in Postgres rejected (Art.); URL is forward-compatible with a media key |
| Role/status mutation delegated to 008's account service | 008 owns the role model, session revocation, and account-status audit | Duplicating role/status logic here risks divergent authz and double audit |
