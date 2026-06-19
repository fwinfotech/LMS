# Research: SSO, SAML & MFA

**Feature ID:** `040-sso-saml-mfa`

Key decisions for the slice and the alternatives weighed. Several entries record where the design
deliberately leans on the already-built 008 (`auth`) and 006 (`tenants`) modules and on the spec's fixed
Clarifications rather than introducing new mechanism.

## Decisions

### D1 — A new `modules/federation`, extending `modules/auth`, not a rewrite of it
**Chosen:** a separate NestJS module that depends on 008's `AuthService` (for session issuance over the
existing `Session` + refresh-token-family rotation/reuse-detection) and the `Account` aggregate, and adds
`FederationService` / `MfaService` / `SignInPolicyService`. **Alternative:** grow all federation/MFA logic
inside `AuthService`. **Why:** keeps `AuthService` focused on the password identity it already owns and
isolates the OIDC/SAML/TOTP infrastructure behind ports (Art. XII), while reusing the security-critical
session path so federated and password sign-ins share one rotation/reuse-detection model (008 INV-3/INV-4)
and "sign out everywhere".

### D2 — Federated session issuance reuses 008's `Session`, never a parallel path
**Chosen:** after a verified assertion, `FederationService` resolves/creates the `Account` and asks the
008 session path to mint a `Session` + token pair exactly as `AuthService.login` does. **Alternative:** a
second session table/issuer for federated sessions. **Why:** a forked session path would duplicate
rotation, reuse-detection, and revocation — the exact bugs 008 already proved out — and would let a
federated session escape "sign out everywhere". FR-003 explicitly requires standing "equivalent to a
password sign-in".

### D3 — Link-after-proof for an existing **local** account (fail-closed against takeover)
**Chosen:** when a provider asserts an email that already has a password (`passwordHash`-bearing) account
in the org, **no session is granted** until the member proves control of that account — by completing its
first factor or an out-of-band email-ownership verification — at which point the `FederatedIdentityLink`
is bound. A `FederationFlow` row holds the pending link until proof succeeds. **Alternative:** auto-link
on matching email. **Why:** the spec Clarification fixes this (account takeover via a forged/registered
IdP email); auto-linking on a provider-asserted email is the canonical SSO takeover vector. Once a link
exists, subsequent sign-ins through that provider reach the account directly (no re-proof).

### D4 — JIT creation defaults to `learner`, gated by a verified-email-domain allow-list
**Chosen:** first successful federated sign-in with no matching account JIT-creates an `Account` populated
from the asserted verified email + display name, in the provider's org, at role `learner` (the 006 default
member role). An admin may restrict JIT to an allow-list of verified email domains; an **empty allow-list
means JIT is disabled** and sign-in is refused for any unmatched identity (FR-015). **Alternative:** JIT
always on, or JIT picking a role from the assertion. **Why:** the spec Clarification fixes role=learner and
the allow-list semantics; honouring provider-asserted roles would let an IdP escalate privilege. Elevation
stays an explicit admin action via 008's `assignRole`.

### D5 — TOTP (RFC 6238) for the second factor; hashed single-use recovery codes
**Chosen:** authenticator-app TOTP via `otplib` (30s step, ±1 window skew), enrolled then **confirmed**
with a current code before it becomes active, issuing a fixed set of recovery codes shown exactly once;
each recovery code stored only as a hash and consumed single-use; regeneration invalidates all prior codes.
**Alternative:** SMS/email OTP, or WebAuthn. **Why:** TOTP is offline-capable, has no per-message cost or
deliverability dependency, and matches the spec's "authenticator-app second factor". WebAuthn is a
documented follow-up. This completes 008's deferred FR-004/005.

### D6 — Organization sign-in policy lives in the 006 `POLICY_CATALOG`, not a new aggregate
**Chosen:** add keys to the existing catalog — `ssoRequired` (`true|false`, default `false`), `mfaRequired`
(`true|false`, default `false`), `permittedSocial` (set over `google`/`microsoft`), `jitEmailDomains`,
`ssoGracePeriodDays` (default `0`), `mfaEnrollmentGraceDays` (default `7`) — bounded by `validatePolicy`
and set via the existing `PUT /v1/organizations/{orgId}/policies/{key}`. **Alternative:** a dedicated
`OrganizationSignInPolicy` table/aggregate. **Why:** 006 already owns the per-org configurable-policy
mechanism with bounds-checking, an admin endpoint, and audit; these are bounded scalar settings that fit
it. A new aggregate would duplicate all of that with no independent lifecycle. (Recorded as a deviation.)

### D7 — Policy enforced at the next authentication boundary, re-evaluated per request (with grace)
**Chosen:** existing sessions are **not** hard-killed when an org enables SSO-required or MFA-required;
instead `SignInPolicyService` re-checks policy on each protected request. SSO-required takes effect at the
next sign-in immediately (grace default 0); MFA-required gives members a bounded enrollment window
(default 7 days, org-configurable within bounds) after which protected actions are blocked until they
enroll. **Alternative:** revoke all sessions on policy enable. **Why:** the spec Clarification fixes this;
mass-revoking mid-flight is hostile to in-progress work and the spec wants a bounded enrollment window.

### D8 — Fail-closed assertion validation; replay defence via a single-use `FederationFlow`
**Chosen:** every OIDC/SAML return is rejected unless signature/issuer/audience/expiry validate AND the
`state` (+ OIDC `nonce`, + PKCE verifier; + SAML `InResponseTo`) matches an unconsumed `FederationFlow`
row, which is then consumed single-use (guarded `updateMany consumedAt: null`). A failed/cancelled/
expired/replayed/tampered return grants no session and returns a generic refusal that reveals nothing
(FR-004). **Alternative:** trust the assertion signature alone. **Why:** signature alone doesn't stop CSRF
or assertion replay; SP-initiated flow + single-use `state` is the standard defence.

### D9 — SP-initiated SAML only; one SP key per provider; OIDC + PKCE for delegated-login and social
**Chosen:** SAML is SP-initiated (`start` → AuthnRequest → signed ACS POST), each provider config carrying
its own SP private key; the redirect-based delegated-login provider and the Google/Microsoft social
options are OIDC authorization-code + PKCE. **Alternative:** IdP-initiated SAML and/or a single platform SP
key. **Why:** SP-initiated preserves `InResponseTo` replay defence and avoids the unsolicited-assertion
surface; a per-provider SP key keeps a compromised key's blast radius to one org (Art. IV/V). (Recorded as
deviations.)

### D10 — Minor federated sign-in is consent-gated via 009; attribute sharing consent-gated
**Chosen:** a minor may use federated/social sign-in only when the org guardian-consent state (009) is
satisfied — `FederationService` calls `ConsentService.isGranted(tenantId, subjectId, purposeKey)` before
issuing a session; an unconsented minor's JIT sign-in is refused fail-closed and grants no usable session,
and provider attribute sharing is consent-gated (Art. VI). **Alternative:** allow the session and gate
later. **Why:** the spec Clarification + Art. VI require fail-closed consent before a usable session.

### D11 — All secret material encrypted-at-rest behind a `SecretBoxPort`; nothing logged or re-returned
**Chosen:** OIDC client secrets, SAML SP private keys, and TOTP seeds are stored only as ciphertext
(AES-GCM via a KMS/env key behind `SecretBoxPort`); recovery codes are stored only hashed and shown once;
no secret/seed/assertion/recovery-code is ever logged or returned after its single display (FR-017).
**Alternative:** store secrets plaintext / reflect them back on read. **Why:** Art. V encryption-at-rest +
"never log secrets"; the spec forbids re-exposure after single display.

### D12 — Idempotency only where the operation is not naturally idempotent
**Chosen:** `Idempotency-Key` on `mfa/enroll`, `mfa/confirm`, `recovery-codes/regenerate` (each mutates
secret state and must not double-apply on retry); the federation `start`/`callback` flow is made safe by
the single-use `FederationFlow` instead (a replayed callback is rejected, not re-applied). **Alternative:**
Idempotency-Key on every POST. **Why:** mirrors 008's choice (idempotency via single-use challenges); the
header adds value only where there's a dedup store and a non-idempotent effect.

## Open follow-ups (carried, not blocking)
- WebAuthn / passkeys and hardware-key second factors as additional MFA methods (D5).
- IdP-initiated SAML behind the same per-org config, with its own anti-replay (D9).
- Additional social providers (Apple, GitHub, …) slotted into `SocialProviderRegistry` behind the same
  per-org permit-list (D6).
- SCIM/directory deprovisioning so that an org removing a member at the IdP revokes their links/sessions.
- A "step-up" re-authentication (re-prompt MFA for high-risk actions) once a consumer needs it.
