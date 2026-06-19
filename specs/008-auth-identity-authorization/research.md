# Research: Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization`

Key decisions and the alternatives weighed. Brief by design.

## Decisions

- **JWT access + refresh, server-side session per refresh family.** Short-lived access token (15m) for
  stateless authz; long-lived refresh token (30d) bound to a `Session` row carrying `familyId` +
  `currentJti`. *Alternative:* opaque server-side session for everything — rejected to keep access-token
  validation stateless while still allowing server-side revocation of the refresh side.

- **Refresh-token rotation with reuse-detection.** Each refresh rotates `currentJti`; replaying a
  rotated-away token revokes the whole `familyId` and audits `auth.refresh_reuse_detected`. *Alternative:*
  non-rotating long-lived refresh — rejected; rotation is the constitutional Art. V requirement and the
  only way to detect token theft.

- **argon2id password hashing** (`@node-rs/argon2`). *Alternative:* bcrypt — rejected; argon2id is the
  current memory-hard recommendation and the constitution's named choice.

- **Credential + role folded onto the Account row** (no separate `Credential` / `RoleAssignment`
  tables). *Alternative:* full normalization per the spec's entity list — deferred; a single account row
  is simpler and sufficient until MFA / multi-role-assignment land.

- **`VerificationChallenge` reused for both email-verify and password-reset** (typed, hashed,
  single-use). *Alternative:* a separate `PasswordResetToken` model — rejected; one single-use challenge
  shape with a `type` discriminator avoids duplication.

- **Canonical `PolicyService` for RBAC + resource ownership.** Authorization decisions live in the
  application layer; controllers only consult it (instructor = own courses, learner = enrolled).
  *Alternative:* scatter checks across controllers — rejected; centralization is what makes the
  deny-without-authorized-role invariant testable.

- **Default-allow `EntitlementPort` + `EntitlementRegistry`.** Access is allowed until billing (029)
  registers the real resolver at runtime. *Alternative:* a hard dependency on billing now — rejected;
  it would invert the dependency and block the feature chain.

- **Enumeration-safe / timing-equalized login + forgot-password.** Missing accounts pay the same hashing
  cost; forgot-password always returns 202. Added during security-review hardening. *Alternative:*
  fast-fail on unknown email — rejected; it leaks which emails are registered.

- **Postgres as source of truth; in-process rate limiting; Redis coordination deferred.** *Alternative:*
  hard Redis dependency for buckets/family-tracking — deferred so local/dev runs work without Redis
  (Art. VIII: Postgres authoritative).

## Deferred (with rationale)
- **MFA/TOTP + single-use recovery codes (FR-004/005):** open clarification on which second-factor
  methods are in scope; building under-specified MFA is a security risk.
- **Audited impersonation (FR-018):** needs a clarified role-to-role matrix and read-only vs full-action
  decision.
- **Auth + admin Access & Roles UI:** owned by features 030/031.
