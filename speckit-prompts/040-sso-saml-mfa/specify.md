Members sign in once through their organization's own identity provider (or a permitted social account) instead of a separate platform password, get an account automatically on first sign-in, link that federated identity to any email account they already have, and protect their account with a second factor plus recovery codes — while each organization enforces its own sign-in and second-factor rules. This completes the MFA/TOTP and recovery-code work deferred by 008 and adds the federated sign-in 008 declared out of scope.

Extends 008 (auth, identity & authorization): account, session/refresh-token families with rotation + reuse-detection, role/ownership authz, rate limiting, audit trail. Builds on 006 (tenancy): per-organization config, organization-configurable policy catalog, explicit per-request organization selector.

Capabilities to build:
- Per-organization identity-provider configuration (a redirect-based delegated-login provider and an assertion-based enterprise federation provider), validated before use, isolated per organization.
- Federated sign-in that establishes a normal platform session on a verified return; reject failed/cancelled/expired/replayed/tampered assertions with a generic refusal.
- Just-in-time account creation on first sign-in from asserted attributes (verified email + display name), placed in the provider's organization.
- Account linking: when the asserted email already has an account in the org, link the federated identity instead of creating a duplicate; members can link/unlink their own identities; never let a member remove their last sign-in method.
- Social sign-in (major mail provider, major workplace provider) gated by organization permission.
- Second factor: authenticator-app enrollment with confirmation, single-use recovery codes shown once, regenerate/remove, count-remaining, recovery-code use is single-use.
- Org policies: require SSO, require second factor, choose permitted social options — bounded by platform allowed values.
- Audit every provider/link/second-factor/policy change; never expose provider secrets, second-factor seeds, or recovery codes after their single display.

Key entities: Identity Provider Configuration, Federated Identity Link, Second Factor Enrollment, Recovery Codes, Organization Sign-in Policy, Account (extended).

Open questions (resolve in clarify):
- Auto-link a federated identity to a matching local (password) account by email, or only after the member proves control of that account?
- On enabling an org SSO/second-factor requirement, force existing sessions immediately, at next sign-in, or after a grace period?
- Which social providers are in scope at launch?
- May an admin restrict just-in-time creation to specific verified email domains, and what default role do JIT-created members get?

Implements AUTH-SSO; satisfies Articles IV, V, X, XVIII (also II/IX, VI).
