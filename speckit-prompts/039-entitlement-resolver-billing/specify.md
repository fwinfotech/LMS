# 039 — Paid Entitlement Resolver (source prompt)

Make "does this account hold a paid entitlement to this resource?" a first-class, lifecycle-managed
fact — the real resolver that the 035 guard and the 008 entitlement registry defer to.

Today billing (029) already registers a live, derived check into the 008 registry: a course is
entitled when it is free, when the account holds an active unexpired subscription whose plan covers it,
or when the account has a paid course invoice for it. That derivation is implicit — there is no explicit
entitlement record, no granted/revoked lifecycle, no event when access opens or closes, and no
seat-grant path (an org buying N seats and assigning them). This slice turns entitlement into an
explicit, resolvable, revocable grant.

Deliver:

1. **Resolve entitlement for account+resource** from the three sources of truth — a purchase (paid
   course invoice), a subscription (active, unexpired, plan covers the resource), and a seat grant (an
   org-held allocation assigned to an account). One reusable resolution answers yes/no with a reason.
2. **Fill the provider port** introduced by 008/035 so the guard and registry delegate to this resolver
   entirely; un-priced (free) resources stay default-allow. No change at enrollment/content call sites.
3. **Entitlement lifecycle:** an entitlement is granted on payment success / subscription activation /
   seat assignment, and revoked on refund, subscription expiry/cancellation, or seat revocation. Each
   transition is exactly-once and announced so downstream capabilities react.
4. **Enrollment integration (015):** enrollment consults the resolver so a paid course denies without a
   held entitlement, and an active entitlement opening (or closing) is reflected in access.
5. **Tenant-scoped:** an entitlement, its source, and its resource always share one organization; a
   grant in one org never opens access in another.

Extends 029 (billing owns purchases/subscriptions/prices); fills the entitlement provider port from 035
and 008; consumed by 015 (enrollment access) and course-content access.

Open questions:
- Does revoking an entitlement (refund/expiry) also withdraw an active enrollment, or only close
  content access while leaving the enrollment record?
- Are seat grants in scope for the first slice, or deferred until a B2B seat-purchase flow exists?
- Grace window on subscription expiry before access closes, or immediate?
- Does refund of one course in a multi-course purchase revoke only that course's entitlement?
