# Implementation Plan: Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization`
**Inputs:** `speckit-prompts/008-auth-identity-authorization/plan.md` · spec: `specs/008-auth-identity-authorization/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). React 19 for auth + admin UI *(UI
  deferred to 030/031)*.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`; `argon2id`
  password hashing (`@node-rs/argon2`); `jsonwebtoken` for access (15m) + refresh (30d) tokens;
  `@repo/shared-kernel` (Result/Either, base VOs/aggregates, DomainError taxonomy, guards/decorators);
  rate-limit + tenant-context + audit common primitives from 001/006/025. Redis specified for rate-limit
  buckets / revocation coordination / token-family tracking — **delivered as Postgres-backed source of
  truth with in-process rate limiting; Redis coordination deferred** *(inferred)*.
- **Storage:** PostgreSQL — models `Account` (credential folded in), `Session` (refresh-token family +
  rotation/reuse state), `VerificationChallenge` (email-verify and password-reset, token hashed). Hot
  session lookup/revocation via indexed Prisma queries. Refresh tokens stored only as JWTs validated by
  signature + per-session current-jti; challenge tokens stored hashed. MFA/RecoveryCode/RoleAssignment/
  ImpersonationGrant models **not built** (deferred).
- **Testing:** Vitest — unit (account lockout/verify/password/role state, email VO + password policy,
  role ranks, policy/ability RBAC + ownership), integration (Prisma repos, register→verify→login→refresh,
  reuse-detection revoking a family, session revocation, password-reset family revocation, audit writes),
  invariant (tenant isolation / deny-without-authorized-role).
- **Target Platform:** api (NestJS). Web auth screens + admin Access & Roles UI deferred to 030/031.
- **Project Type:** SpecKit "Web application" (backend `apps/api` + frontend), extended to the 4-app
  monorepo; this slice touches `apps/api` (+ `packages/database` schema).
- **Performance Goals:** sign-in p95 < 300 ms (excluding deliberate hash cost); policy/ability
  evaluation p95 < 10 ms; "sign out everywhere" effective within 60 s; token-rotation overhead p95
  < 50 ms.
- **Constraints:** tenant isolation (IV) — every account/session/challenge carries `tenant_id`,
  unique email per tenant, filtered by tenant; rate-limited public flows (V) for register/login/verify/
  forgot/reset; `X-Org-Id` organization context required on tenant-scoped public POSTs → 422 if absent;
  append-only hash-chained audit (II/IX) for sensitive events; no secrets/tokens/PII in logs (V); typed
  errors 401/403 (unauthorized/forbidden) / 409 (invalid state) / 422 (validation); `/v1` + pagination
  on session collections.
- **Scale/Scope:** tens of thousands of accounts per organization; multiple concurrent sessions per
  account; bursty login/reset traffic; auth throughput bounded by argon2id cost and the rate limiter.

## Constitution Check

- [x] Gate 1 (pre-research): V (refresh rotation + reuse-detection + server-side revocation; RBAC +
  resource-scoped authz in the application layer; rate-limited public flows; no secrets/PII in logs),
  X (typed errors, `/v1`, pagination), XII (domain free of framework/SQL; thin controllers; ports), IV
  (every account/session scoped by `tenant_id`), II/IX (append-only audit for role changes), XI
  (OpenAPI-first), XVII/XVIII (strict TS; class-validator DTOs at the boundary), XX (test plan incl.
  invariant tests) — no violations.
- [x] Gate 2 (post-design): re-checked. Deviations: MFA/TOTP, single-use recovery codes, audited
  impersonation, and the auth/admin UI deferred (see Complexity Tracking); Redis coordination deferred
  to in-process + Postgres source-of-truth; `Idempotency-Key` not applied to register/verify/reset
  (idempotency achieved via single-use hashed challenges + unique-email conflict).

## Design notes

- **data-model.md:** aggregates `Account` (status pending/active/suspended, `emailVerified`, `role`,
  `failedLogins`/`lockedUntil` lockout at 5 fails / 60 s, `passwordChangedAt`), `Session` (device, ip,
  lastActiveAt, `familyId`, `currentJti`, expiresAt/revokedAt — rotation + reuse-detection), and
  `VerificationChallenge` (type email_verify | password_reset, hashed token, single-use, expiring).
  Value objects `EmailAddress` (normalized lowercase, format-validated) and the `assertPasswordStrength`
  policy (≥10 chars, letters + digits). Roles + ranks
  (`super_admin`>`org_owner`>`org_admin`>`instructor`>`learner`). Invariants: one-tenant scope on all
  records (unique email per tenant); password reset/change AND role change revoke all of the account's
  sessions; replay of a rotated-away refresh token revokes the whole family.
- **contracts/:** REST under `/v1` — `POST /auth/register`, `POST /auth/verify-email`, `POST /auth/login`,
  `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/forgot-password`, `POST /auth/reset-password`,
  `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/sessions/revoke-all`,
  `PUT /v1/admin/members/:accountId/role`. Typed errors (401 invalid-credentials/token, 403 missing-authz/
  not-verified, 409 email-taken, 422 validation / missing org context); regenerate `@repo/api-client`.
- **application:** `AuthService` orchestrates register / verifyEmail / login / refresh (+ detect reuse) /
  logout / listSessions / revokeSession / revokeAllSessions / forgotPassword / resetPassword / assignRole
  (+ createInvitedAccount / setMemberStatus for 010). `PolicyService` is the canonical RBAC + ownership
  ability layer (canManageRole / canManageMembers / canManageResource / canAccessEnrolled).
  `EntitlementRegistry` + default-allow adapter (FR-015) for 015/029. Sensitive state changes emit
  identity domain events via the outbox; use cases stay free of HTTP/SQL.
- **infrastructure:** Prisma repositories implementing the domain account/session/challenge ports
  (events → outbox in the same tx); `argon2id` hasher adapter; JWT token service (access + refresh,
  secrets from env with dev defaults); default-allow `EntitlementPort` adapter (replaced by billing in
  029 via the registry); audit write via the 001/025 `AuditRecord` port.
- **presentation:** thin controllers; class-validator DTOs under the global ValidationPipe; `JwtAuthGuard`
  + `@CurrentUser` (Principal); `@CurrentTenantId` (X-Org-Id) on public tenant-scoped flows;
  `@RateLimit` on register/login/verify/refresh/forgot/reset; `@Audit('auth.role_changed')` on role
  assignment.
- **frontend:** apps/web auth screens + apps/admin Access & Roles UI — **deferred to 030/031**; this
  slice exposes the API surface they consume.
- **observability:** structured logs with correlation IDs and zero secrets/tokens/PII; audit events for
  sign-in / failed sign-in / refresh-reuse-detected / session-revoked / role-changed / password-reset.
- **quickstart.md:** bring up api; register → verify → login → refresh → replay old refresh (family
  revoked) → open a second session → "sign out everywhere" → reset password (sessions end) → as admin
  change a member's role and observe their sessions end and ownership-scoped 403.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| MFA/TOTP, single-use recovery codes deferred (FR-004/005) | Slice scoped to identity + session + authz core; MFA needs a clarified method matrix | Building MFA now would block the dependent feature chain on an open clarification |
| Audited impersonation deferred (FR-018) | Needs a clarified role-to-role matrix and read-only vs full-action decision | Shipping it under-specified risks a security hole |
| Auth/admin UI deferred to 030/031 | Backend-first; UI features own the screens | Hand-built screens here would duplicate 030/031 work |
| Redis coordination → in-process rate limit + Postgres source-of-truth | Redis optional in local/dev; Postgres is the authoritative store (Art. VIII) | A hard Redis dependency would block local runs |
| No `Idempotency-Key` on register/verify/reset | Idempotency achieved via single-use hashed challenges + unique-email conflict | Adding the header without a deduplication store adds surface with no benefit here |
