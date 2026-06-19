# Tasks: Users & Profiles

**Feature ID:** `010-users-profiles` · plan: `specs/010-users-profiles/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Build in layer order.
> Reflects what was actually built (apps/api `modules/users`, merged `da34477`).

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `apps/api/src/modules/users` clean-layer dirs (domain / application /
  infrastructure / presentation), `users.module.ts`, `users.tokens.ts` (port DI tokens).

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma models `UserProfile` (account-unique, tenant_id, displayName, avatarUrl,
  phone, locale, timezone, notify{Email,Push,InApp}, soft-delete) and `Invitation` (tenant_id, email,
  role, status, tokenHash, invitedBy, expiresAt, accepted/revokedAt) with indexes `(tenant_id,email)`,
  `(tenant_id,status)` and partial-unique `(tenant_id,email) WHERE pending`; update test-harness TRUNCATE list.
- [x] T011 [test] Integration: partial-unique pending index rejects a duplicate live pending invite;
  tenant-scoped indexes return only own-org rows.

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Invitation` aggregate with state machine (issue/accept/revoke/expire, isExpired),
  emitting `MemberInvited`/`InvitationAccepted`/`InvitationRevoked`; errors (`InvitationNotPendingError`,
  `InvitationExpiredError`, `InvitationNotFoundError`, `MemberEmailTakenError`, `ProfileNotFoundError`).
- [x] T021 [test] Domain unit: accept only while pending + within window; revoke only while pending;
  expire reconciles a time-expired pending; double accept/revoke throws not-pending.
- [x] T022 [domain] [P] Profile field validators/VOs (display name 1–100, avatar http(s) URL, phone
  format, locale via Locale VO, timezone via TimezoneId VO); `ProfileSnapshot`/`NotificationPrefs` types.
- [x] T023 [test] [P] Unit: each validator accepts valid and rejects malformed input with a typed
  validation error naming the field.

## Phase 4 — Application (use cases)
- [x] T030 [app] `ProfileService` — GetMyProfile (default-on-first-read), UpdateMyProfile (consent-gated
  phone via 009; drop stored phone if consent lost on persist; erased-subject refused), UpdateMyPreferences.
- [x] T031 [test] Use-case unit/integration: phone write denied without `contact_details` consent then
  allowed once granted; preferences persist; erased subject refused read/write (clock injected).
- [x] T032 [app] `InvitationsService` — invite (admin-only, rank-bounded role, dedupe live pending,
  reconcile expired→fresh, race-safe on pending-unique), accept (token → 008 createInvitedAccount +
  default profile), revoke; audit on each.
- [x] T033 [test] Integration: invite then resend returns same pending (no duplicate); accept creates
  account + profile in the right org with the right role; accept after expiry/revoke refused; revoke blocks accept.
- [x] T034 [app] `MembersService` — list (paged/searchable/filterable, tenant-scoped, admin-only), get,
  changeRole + setStatus delegated to 008's AuthService (policy + session revoke + audit).
- [x] T035 [test] Integration: list/search scoped to actor's tenant; non-admin denied; role/status change
  takes effect and is audited.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] Prisma repos — `PrismaUserProfileRepository`, invitation repository (create/save/
  find-by-id/by-token-hash/pending-by-email), `PrismaMemberQueryRepository` (tenant-scoped read model).
- [x] T041 [test] Integration against local Postgres: repo round-trips, tenant filtering, token-hash lookup.
- [x] T042 [infra] [P] `NotifierPort` adapter (acceptance-token fallback until 021); `UserProfilePiiAdapter`
  registered with 009 `SubjectDataRegistry` (erasure scrubs profile PII; export includes it).
- [x] T043 [test] [P] Integration: erasure makes profile fields unreadable while audit/consent survive (FR-015).

## Phase 6 — Presentation
- [x] T050 [api] Controllers + validated DTOs + guards + OpenAPI tags: `ProfileController`
  (`/v1/me/profile`, `/v1/me/preferences`), `InvitationsController` (`/v1/invitations`, public
  `/accept` rate-limited, `/:id/revoke`), `MembersController` (`/v1/users`, `/:id`, `/:id/role`,
  `/:id/status`). Regenerate `@repo/api-client`.
- [x] T051 [test] Contract/e2e: typed 403 (consent/not-allowed/role-above-rank), 409 (invite transition /
  duplicate email), 422 (validation); boot-verified over HTTP including the escalation block.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `UsersModule`; export 008 `AuthService` and add `createInvitedAccount` /
  `setMemberStatus` / `Account.deactivate`+`activate` / `policy.canManageMembers`+`canManageRole`;
  refactor 009 provider arrays → `SubjectDataRegistry` and register `UserProfilePiiAdapter`.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **Tenant isolation (Art. IV):** members are invisible across organizations — a cross-org
  admin's list returns 0 and `get` of another org's member is not-found.
- [x] INV-2 **Tenant isolation (Art. IV):** a cross-org admin cannot change another org member's role or
  status (target account not even visible → not-found).
- [x] INV-3 **Consent-absent denial (Art. VI):** a consent-gated PII field (phone) is denied while
  `contact_details` consent is absent (consent-required error).
- [x] INV-4 (inferred) **No privilege escalation:** an admin cannot invite or assign a role above their
  own rank (`canManageRole`-gated) — caught and fixed in adversarial review.
