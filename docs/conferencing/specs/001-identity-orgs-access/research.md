# Research: Identity, Organizations & Access Control (001)

**Date**: 2026-06-11 · **Spec**: [spec.md](./spec.md) · **Mode**: autonomous (overnight) — every decision below is recorded with rationale and the alternatives considered; nothing was left as NEEDS CLARIFICATION.

Decisions R1–R6 map 1:1 to the feature's clarify-focus list. R7+ are implementation-level
unknowns extracted from the Technical Context of [plan.md](./plan.md).

---

## R1 — Permission matrix representation (clarify item 1)

**Decision**: Code-level, enum-backed permission matrix in `packages/shared/src/rbac.ts`:
a `Permission` string-literal union (e.g. `'org:settings:update'`, `'member:role:update:privileged'`)
and a `const ROLE_PERMISSIONS: Record<OrgRole, ReadonlySet<Permission>>` table that is the
single executable encoding of spec FR-017. The API's `PermissionsGuard` and both frontends
import the same table (guard enforces; UI only hides/disables — never authorizes).

**Rationale**: The six roles and their capabilities are fixed by the constitution (Article VI)
and spec FR-012/FR-017 — they are product law, not tenant data. A compile-time table gives
exhaustive `Record<OrgRole, …>` type-checking (a new permission that misses a role is a
type error), trivially supports the exhaustive matrix test (SC-003), and keeps frontends and
backend from drifting. SSO/SCIM (V2) maps external groups onto the six roles, so nothing here
blocks it.

**Alternatives considered**:
- *DB-backed Role/Permission tables*: rejected — adds joins and migration surface for data
  that never varies per tenant; invites accidental tenant-level mutation of the matrix,
  which FR-012 forbids.
- *CASL/casbin policy engine*: rejected — policy DSLs obscure the default-deny proof the
  matrix test needs; a typed table is simpler (Article V) and auditable by reading one file.

## R2 — Multi-org membership modeling (clarify item 2)

**Decision**: `Membership` is a first-class table (`accountId`, `organizationId`, `role`,
`status`, timestamps). The MVP single-active-org rule is enforced by a **partial unique index**
`UNIQUE (account_id) WHERE status = 'ACTIVE'` (raw SQL — Prisma cannot express partial
indexes) plus a transactional application check that returns `409 ALREADY_IN_ORGANIZATION`.
Revoked memberships are retained as history rows. Lifting the MVP rule later = dropping one
index + the app check; no schema reshaping.

**Rationale**: Spec FR-008 and the standing decision ("model Membership for multi-org later").
The partial index makes isolation/exclusivity hold *by construction* (Article VII spirit) even
under concurrent invite acceptances — the database, not handler code, is the last line.

**Alternatives considered**:
- *`organizationId` column on Account*: rejected — exactly the restructuring FR-008 forbids.
- *App-level check only*: rejected — race between two concurrent acceptances could create two
  active memberships; constitution prefers data-layer enforcement.

## R3 — Guest attribution & de-duplication (clarify item 3)

**Decision**: Two-token model.
1. **Join authorization** — a `GuestJoinAuthorization` row (org, opaque `meetingRef` string,
   `expiresAt`, `revokedAt`) plus a signed join token (jose JWT: `purpose: 'guest_join'`,
   `jti` = authorization id, `org`, `meetingRef`, `exp`). One authorization backs one meeting
   link; many guests may share it. Features 002/003 will issue these per meeting; 001 ships
   the org-scoped issuance endpoint so the primitive is testable against a placeholder
   `meetingRef` (spec Assumptions).
2. **Guest identity + guest session token** — `POST /guest/identify` validates the join token
   against the DB row (expiry/revocation re-checked server-side), creates a `GuestIdentity`
   row (claimed display name, authorization id, org+meeting scope, timestamps) and returns a
   short-lived guest session JWT bound to that `guestIdentityId`. Reconnects present the guest
   session token (`POST /guest/resume`) and resolve to the **same** identity (FR-036); a guest
   who lost the token gets a new identity — matching the spec's display-name-collision edge
   case (identities stay distinct; attribution is by record, not name). No cross-meeting
   correlation exists because nothing links guest identities across authorizations.

**Rationale**: Standing decision ("guest join = signed scoped expiring join tokens"); Article
III (display name only), Article IX (no email/phone/credential collected — FR-039), Article
XIV (every guest action attributes to a stable record).

**Alternatives considered**:
- *Cookie/device fingerprinting for dedupe*: rejected — covert identifiers violate data
  minimization and DPDP posture for account-less people.
- *Per-guest one-time join tokens only*: rejected for 001 — link semantics (one URL shared
  with a client) are owned by 002/003; the authorization row supports both styles later.

## R4 — MFA factors, secret storage & recovery-code policy (clarify item 4)

**Decision**:
- **Factor**: TOTP per RFC 6238 via the **`otpauth`** library (pure JS, ESM, Web-Crypto based;
  no native build). 6 digits, 30 s period, SHA-1 (authenticator-app compatibility), validation
  window ±1 step (spec clock-drift edge case).
- **Secret storage**: the TOTP secret is encrypted at rest with AES-256-GCM
  (`node:crypto`), key from env `MFA_ENC_KEY` (32-byte base64). Never logged, never returned
  after enrollment confirmation (FR-043). Enrollment is two-step: provision (secret +
  `otpauth://` URI shown once, state `pending`) → confirm with a valid code (state `enabled`).
- **Recovery codes**: 10 codes per FR-030, each 10 chars from a 32-char Crockford-base32
  alphabet (50 bits entropy), displayed exactly once, stored **SHA-256 hashed** in
  `MfaRecoveryCode` rows, consumed atomically on use (`usedAt`), regeneration invalidates all
  prior codes. High-entropy random codes do not need a slow KDF; SHA-256 keeps sign-in latency
  flat.
- **Enforcement**: `PermissionsGuard` blocks every Owner/Admin-only permission with
  `403 MFA_ENROLLMENT_REQUIRED` until the actor's account has MFA enabled (FR-028); sign-in
  for enrolled accounts returns `status: 'mfa_required'` + a 5-minute single-purpose challenge
  token, completed by `POST /auth/mfa/challenge` (TOTP or recovery code). Owner can reset any
  member's MFA; Admin only non-privileged members' (FR-032). SMS/email OTP and WebAuthn are
  deferred (spec Out of Scope).

**Rationale**: Feature standing decision (TOTP, otpauth/otplib pure-JS, hashed recovery
codes). `otpauth` chosen over `otplib` because it is a single dependency-free ESM package with
first-class `otpauth://` URI generation; `otplib` v12 pulls plugin packages and its v13 was in
flux. Encrypting (not hashing) the TOTP secret is required because the server must compute
codes; AES-256-GCM with an env key is the strongest option without an HSM/KMS dependency
tonight (KMS adapter can replace the key source later without schema change).

**Alternatives considered**: `otplib` (heavier plugin model); `speakeasy` (unmaintained);
storing the secret plaintext (violates FR-043 defense-in-depth); WebAuthn now (deferred V2).

## R5 — Password hashing & policy (clarify item 5)

**Decision**:
- **KDF**: **argon2id in pure JS via `@noble/hashes/argon2`** (audited, zero-dep, no native
  build — satisfies the standing decision's "argon2id if pure-JS impl available" branch).
  Parameters: m = 19 456 KiB (19 MiB), t = 2, p = 1 (OWASP first-recommended argon2id
  configuration), 16-byte random salt, 32-byte output, stored PHC-encoded
  (`$argon2id$v=19$m=19456,t=2,p=1$…`). The hash routine lives behind a small
  `PasswordHasher` service so the scrypt fallback (`node:crypto` scrypt, N=2^17, r=8, p=1)
  can be swapped in if pure-JS latency proves unacceptable on target hardware — **recorded
  choice: argon2id (pure JS)**.
- **Policy** (FR-002): min 12 / max 128 chars, compromised-password screening, no composition
  rules, no rotation. Policy is a Zod schema in `packages/shared` so web/admin forms and the
  API DTO validate identically.
- **Breach screening**: `PasswordBreachPort` with two adapters — default **bundled top-list
  adapter** (SHA-1 set of the ~100k most common breached passwords, packaged as a data file;
  offline, deterministic for tests) and an optional **HIBP k-anonymity range-API adapter**
  (env-enabled, never sends the full hash). Dev/test/MVP run the bundled adapter (standing
  decision: external services behind ports, mocked in tests).
- **Lockout** (FR-003): counter + `lockedUntil` columns on `Account`; 5 consecutive failures
  (password or MFA step) → 15-minute lock; sign-in during lock returns `429 ACCOUNT_LOCKED`
  with `Retry-After`; success resets the counter; lockout is audited and the holder notified
  via the email port.
- **Reset** (FR-004): single-use token, SHA-256-hashed at rest, 60-minute TTL; completing a
  reset terminates all other sessions and never touches MFA.

**Rationale**: argon2id is the modern standard; `@noble/hashes` is the only audited pure-JS
implementation, keeping the repo free of native/postinstall build steps (a real constraint —
pnpm 11 `allowBuilds` gotcha in CLAUDE.md). OWASP's 19 MiB profile keeps pure-JS latency in
the low hundreds of ms. Length-plus-breach-screening beats composition/rotation rules per
current NIST guidance and is what the spec fixed in C6.

**Alternatives considered**: native `argon2` npm package (native build, violates pure-JS
standing decision); `bcrypt` (72-byte truncation, weaker memory-hardness); live HIBP as the
default (network dependency in the sign-up critical path; kept as opt-in adapter).

## R6 — DPDP lawful basis & data-principal rights (clarify item 6)

**Decision** (implements spec C7):
- **Account-holders**: sign-up requires accepting the platform terms; a `TermsAcceptance` row
  (account, `termsVersion`, timestamp) is written in the same transaction — append-only,
  re-collected when the version changes (Article VIII). Rights endpoints: `GET /me/export`
  (profile + membership + invitation involvement as JSON), `PATCH /me` (correction),
  `POST /me/erasure` (anonymizes `displayName`/`email` to a pseudonymous marker, scrubs
  credentials/MFA, ends sessions, keeps the `Account` row id as the pseudonymous reference so
  audit entries keep resolving). Erasure of a sole Owner is refused `409 LAST_OWNER` until
  ownership is transferred or the org is closed.
- **Guests**: lawful basis recorded as service delivery requested by the organization
  (captured structurally: every `GuestIdentity` is bound to an org-issued authorization).
  Guests exercise rights through the organization; an org-scoped guest-erasure path
  anonymizes the claimed display name while audit entries persist pseudonymously.
- **Audit-vs-erasure**: audit entries are never deleted by erasure (compliance evidence,
  Article XIV); they reference actor ids, which after erasure resolve to anonymized records.

**Rationale**: Articles IV, VIII, IX, XIV; spec FR-041/FR-042/FR-043 and clarification C7.

**Alternatives considered**: hard-deleting accounts (breaks audit attribution and FK
integrity); storing consent as a boolean column (loses versioning — violates Article VIII).

## R7 — Sessions: JWT shape, rotation, and immediate revocation

**Decision**: Short-lived access JWT + rotating opaque refresh token, with the **database as
the per-request authority**:
- **Access token** (jose, HS256, 256-bit `JWT_SECRET` env, TTL 15 min): claims are only
  `sub` (accountId), `sid` (sessionId), `purpose: 'access'`. **No role/org claims.** The auth
  guard verifies the signature, then loads session + account + active membership from
  Postgres on every request. This is what makes FR-011/FR-016 ("immediately, including
  active sessions") literally true: revoking a membership or changing a role is effective on
  the very next request, with zero token-invalidation machinery.
- **Refresh token**: 256-bit random opaque value, SHA-256-hashed in the `Session` row,
  **rotated on every refresh**; presenting a superseded refresh token (reuse) revokes the
  whole session and audits it. Idle expiry 7 days (sliding `lastUsedAt`), absolute expiry
  30 days — both env-tunable (FR-005 inactivity expiry).
- **Transport**: access token as `Authorization: Bearer` held in SPA memory; refresh token
  delivered both as an `httpOnly; Secure; SameSite=Strict` cookie (path-scoped to
  `/auth/refresh`, used by browsers) and in the JSON body (used by tests/non-browser
  clients). Session list/termination endpoints satisfy FR-005; password change/reset and
  membership revocation bulk-revoke sessions.
- **Sign-in challenge & guest tokens** reuse the same jose service with distinct `purpose`
  claims (`mfa_challenge`, `guest_join`, `guest_session`) so a token can never be replayed
  across flows.

**Rationale**: Standing decision (short-lived JWT access + rotating refresh, jose pure-JS).
The DB-check-per-request design was chosen deliberately over stateless JWTs because the spec
makes immediacy a hard requirement (FR-011, FR-016, US2-AS6); at MVP scale one indexed PK
lookup per request is negligible, and the short access TTL still bounds damage if the DB
check were ever cached.

**Alternatives considered**: stateless role-claim JWTs + denylist (revocation lag or a
denylist that grows unboundedly); server-side opaque sessions only (loses the cheap signed
guest/challenge token reuse); Redis session cache (new infra dependency — deferred until
measured need, mirroring the BullMQ standing decision).

## R8 — RBAC guard, default-deny & denial auditing

**Decision**: A global guard chain in `apps/api`:
1. `AuthGuard` (global `APP_GUARD`): every route requires a valid access token **unless**
   explicitly marked `@Public()` (sign-up, sign-in, verify, reset, invitation preview/accept
   entry, guest identify/resume, health, docs).
2. `PermissionsGuard` (global, after auth): routes declare
   `@RequirePermission('invitation:create')` (+ `@OrgScoped()` to bind the `:orgId` param).
   The guard resolves the actor's **active membership in that org**, checks the R1 matrix,
   enforces the MFA precondition for privileged permissions (R4), and **denies by default**:
   an authenticated, non-`@Public` route with *no* permission metadata is refused 403 — a
   handler cannot be accidentally exposed (Article VI default-deny; spec US2-AS5).
3. Every denial (no membership, matrix miss, MFA gate, auditor write attempt) emits an
   `access.denied` audit event with actor, attempted permission, target, correlation id
   (FR-013) before the 403 leaves the filter.
4. Self-resource routes (`/me/**`) require only authentication; org routes require
   membership + permission. "Own-scope" rules (Host sees own items) are query-level filters
   (R9), not guard concerns.

**Rationale**: Guard + decorator is the canonical NestJS pattern and matches the plan prompt;
making the *absence* of metadata a denial converts default-deny from convention into
mechanism. Centralizing denial auditing in one place guarantees SC-003's "denied **and**
logged" for every cell.

**Alternatives considered**: per-controller guards (forgettable — violates default-deny);
interceptor-based auditing (runs after handler — too late for thrown 403s).

## R9 — Tenant scoping at the data-access layer

**Decision**: `packages/database` exports a **Prisma Client Extension** factory
`createTenantClient(prisma, organizationId)` that, for every tenant-owned model
(`Membership`, `Invitation`, `OrganizationDomain`, `GuestJoinAuthorization`, `GuestIdentity`,
`AuditEvent`), injects `organizationId` into every `where`/`data` clause via `$extends` query
hooks, and **throws** on any operation that attempts to address another org. In the API a
request-scoped `TenantPrismaService` builds the tenant client from the org resolved by the
guard chain — handlers and services never see the raw client for tenant models. Cross-tenant
invisibility is surfaced as **404** (not 403) so resource existence in other orgs cannot be
probed (FR-010, SC-004). Account-level models (`Account`, `Session`, `VerificationToken`,
`MfaRecoveryCode`, `TermsAcceptance`) are not org-owned and are accessed through dedicated
repositories keyed by the authenticated `accountId` only.

**Rationale**: Article VII demands data-access-layer scoping "not left to individual
handlers"; client extensions are Prisma 7's supported mechanism. The isolation test suite
(SC-004) then only has to prove the extension, not every handler.

**Alternatives considered**: Postgres row-level security (strongest, but Prisma connection
pooling makes per-request `SET app.org_id` fragile with the pg adapter; revisit when 009
lands); repository discipline alone (exactly the per-handler trust Article VII forbids).

## R10 — Audit recording before feature 009 lands

**Decision**: An `AuditModule` exposing a single `AuditRecorder` port
(`record(event: IdentityAccessEvent): Promise<void>`) used by every service and the guards.
Events are written to an `AuditEvent` table (actor type/id, action, target type/id, old/new
JSON values, correlation id, org scope, timestamp) inside the same transaction as the state
change wherever one exists. The table is **append-only by convention** in 001: the
repository exposes only `create` and `read`; no update/delete code path exists. The
hash-chain columns and database-level `BEFORE UPDATE/DELETE` triggers arrive with feature
009 in `prisma/migrations-extra/append_only.sql` (file already stubbed) — events recorded by
001 migrate into that backbone without loss because the schema is designed to 009's field
contract (FR-040). This is recorded as a constitution exception in plan.md (Article XIV).

**Rationale**: Spec FR-040 explicitly prescribes this sequencing ("until it lands, events are
captured through the same recording interface so no event is lost").

**Alternatives considered**: building the hash chain now (out of scope — feature 009 owns it;
doing it twice risks divergent chains); logging events to pino only (operational logs are not
evidence — Article XIV separation).

## R11 — Email delivery port

**Decision**: `EmailPort` interface (`sendInvitation`, `sendVerification`, `sendPasswordReset`,
`sendLockoutNotice`, `sendSecurityNotice`) with two adapters: **`DevMailboxAdapter`**
(default for dev/tests — captures messages in memory, exposes them to tests, and logs only
*metadata* (template + recipient hash) at debug level so tokens never reach logs) and an
**SMTP adapter stub** wired by env (`EMAIL_TRANSPORT=smtp`) for later — no live sends tonight
(standing decision). Email dispatch is fire-and-forget with retry-once semantics; delivery
failure never blocks the underlying record (spec Assumptions).

**Rationale**: Standing decision (email = SMTP/transactional adapter, no live sends, mocked
in tests); FR-043 forbids tokens in logs.

**Alternatives considered**: nodemailer wired live (no SMTP creds overnight; pointless risk);
writing emails to an outbox DB table (adds schema for feature 016's problem — deferred).

## R12 — Invitation expiry & scheduled work

**Decision**: Expiry is enforced **authoritatively at use-time** — acceptance re-validates
status, expiry instant, domain restriction and the single-org rule inside one transaction
(FR-022) — and **reflected at rest** by an idempotent sweeper (`@nestjs/schedule` cron, every
5 min) that claims due rows with `SELECT … FOR UPDATE SKIP LOCKED` and transitions
`PENDING → EXPIRED`, emitting one audit event per invitation (keyed by invitation id +
transition, so re-runs are no-ops). The same pattern sweeps expired sessions and stale
pending MFA enrollments.

**Rationale**: Article X (server-authoritative, idempotent, bucketed by due-time) and the
standing scheduler decision (no BullMQ until scale requires). Use-time validation means a
missed tick can never let an expired invite be accepted — the sweeper is bookkeeping, not
security.

**Alternatives considered**: BullMQ delayed jobs (infra not warranted — standing decision);
computing status only at read time (leaves FR-020's "expiry reflected in status" and US7's
history view unsatisfied).

## R13 — Database constraints Prisma cannot express

**Decision**: Three raw-SQL constraints ship in the feature's Prisma migration (created with
`prisma migrate dev --create-only`, SQL appended) and are mirrored append-only in
`packages/database/prisma/migrations-extra/identity_constraints.sql` per Article XVI:
1. `CREATE UNIQUE INDEX "membership_one_active_per_account" ON "Membership"("accountId") WHERE "status" = 'ACTIVE';` (R2)
2. `CREATE UNIQUE INDEX "invitation_one_pending_per_email_org" ON "Invitation"("organizationId", "email") WHERE "status" = 'PENDING';` (FR-021 supersede invariant; emails are stored lowercased by the application — data-model.md Conventions — so no `lower()` expression is needed)
3. An `AuditEvent (organizationId, createdAt DESC)` index — expressible in Prisma; listed here only because it pairs with 009's later trigger work. (Kept in schema.prisma `@@index` instead — see data-model.md.)

Column identifiers above match the Prisma camelCase field names (no `@map` is used —
data-model.md is authoritative for the exact SQL).

**Rationale**: Article XVI — migrations are the source of truth; non-declarative constraints
live in `prisma/migrations-extra/`.

**Alternatives considered**: app-level uniqueness only (race-prone — see R2).

## R14 — Frontend app split, forms & contract mocks

**Decision**:
- **apps/web (self-service)**: sign-up, email verification, sign-in (+ MFA challenge),
  forgot/reset password, invitation acceptance, guest join (`/join/…` — display name only,
  WCAG 2.2 AA, en+hi), organization creation, account settings (profile, password, sessions,
  MFA enrollment/recovery codes, export/erasure, terms re-acceptance).
- **apps/admin (org administration)**: member directory + role editor, invitations (create/
  list/revoke), org settings + domain restrictions, identity/access event history (US7
  surface incl. per-member access-history filter), member MFA reset / forced password reset.
- **Stack discipline**: TanStack Query v5 over `@repo/api-client` only (Article XIX); forms
  via RHF + the shared Zod schemas (R5); all strings via i18n keys (en + hi); 403 rendered as
  a typed "not permitted" state and 409 as typed conflict states (per stack reference).
- **Mocks**: MSW handlers typed from the generated OpenAPI schema via **`openapi-msw`**
  (thin typed wrapper over the committed `packages/api-client/src/schema.ts` types), so the
  single mock layer cannot drift from the contract (Article XX) and screens can build before
  endpoints land.

**Rationale**: The 001 plan prompt assigns admin-console screens to `apps/admin` and
self-service to `apps/web`; existing scaffold conventions (hooks/, pages/, locales/) are
followed exactly.

**Alternatives considered**: Orval-generated TanStack hooks + MSW (heavier codegen switch
mid-scaffold; openapi-fetch is already the committed pattern); hand-written MSW handlers with
untyped payloads (drift risk — violates Article XX).

## R15 — Token formats at rest & transport summary

**Decision**: Every server-stored secret is non-recoverable at rest:

| Artifact | Transport | At rest | TTL |
|---|---|---|---|
| Password | — | argon2id PHC string (R5) | until changed |
| Access JWT | `Authorization: Bearer` | not stored | 15 min |
| Refresh token | httpOnly cookie + body (R7) | SHA-256 hash on `Session` | 7 d idle / 30 d max |
| MFA challenge token | response body, single purpose | not stored | 5 min |
| TOTP secret | shown once at enrollment | AES-256-GCM (env key) | until reset |
| Recovery codes | shown once | SHA-256 hash each | until used/regenerated |
| Email verify / reset / email-change token | emailed link | SHA-256 hash on `VerificationToken` | 24 h / 60 min / 24 h |
| Invitation token | emailed link | SHA-256 hash on `Invitation` | org-configured 1–30 d (default 7) |
| Guest join token | link (issued by 002/003 later) | authorization row id (`jti`) | issuer-set ≤ meeting window |
| Guest session token | response body | not stored (binds `guestIdentityId`) | authorization window |

**Rationale**: FR-043 (never expose credentials/secrets/session identifiers); single-use
semantics enforced by hashing + `usedAt` columns; jose `purpose` claims prevent cross-flow
replay.

**Alternatives considered**: storing raw tokens for "resend" convenience (rejected — resend
issues a fresh token and supersedes the old, keeping at-rest non-recoverability).

---

## Clarifications / Assumptions recorded (autonomous resolutions)

1. **Agent-context update skipped** — the orchestrator owns `CLAUDE.md` SPECKIT markers and
   extension hooks per tonight's run instructions; recorded here instead of executed.
2. **`meetingRef` is an opaque string** until feature 002 introduces a `Meeting` model; the
   FK is added by 002's migration (additive).
3. **404-for-cross-tenant** (not 403) chosen to avoid existence leaks; recorded as the
   FR-010 reading (an org's members cannot even learn that a foreign resource id exists).
4. **MFA failures count toward the same 5-attempt lockout counter** as password failures —
   the spec's "5 consecutive sign-in attempts" is read as covering both factors of one
   sign-in pipeline.
5. **Auditor self-service carve-out** (FR-014): `/me/**` endpoints are exempt from the
   read-only rule — Auditors manage their own credentials/MFA/sessions like any account.
6. **No IP address stored on sessions** at MVP (data minimization, Article IX): session list
   shows user-agent + timestamps; revisit if abuse telemetry requires it (recorded trade-off).
7. **Sign-up before verification**: unverified accounts can sign in to a restricted state
   (resend verification, manage own profile) but cannot create an org or accept invitations
   (FR-001 gates those two actions, not sign-in itself).
8. **Email uniqueness is global and case-insensitive** (stored lowercased); an erased
   account's email is replaced by a pseudonymous placeholder, freeing the address for re-use.
