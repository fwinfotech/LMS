# Research: Users & Profiles

**Feature ID:** `010-users-profiles`

Key decisions made during the build, with rejected alternatives. Items not stated in the source prompt are
marked (inferred from implementation).

## D1 — Preferences folded into the profile (inferred)
**Decision:** language, timezone, and notification flags live as columns on `UserProfile`, not a separate
`UserPreferences` entity. **Alternative rejected:** a distinct preferences table/aggregate — adds a join
and a second write path with no behavioral gain since preferences are 1:1 with the profile and edited on
the same screens. `GET/PUT /v1/me/preferences` are thin projections over the same record.

## D2 — Contact phone is the consent-gated PII field (inferred mapping)
**Decision:** the spec's "permission-required personal field" is realized as `phone`, gated behind a new
`contact_details` consent purpose checked via 009's consent ledger; a missing grant returns a typed
consent-required error naming the purpose. On every persist the phone is dropped if consent is no longer
held. **Alternative rejected:** storing the field optimistically and reconciling later — violates Art. VI
(capture only with permission).

## D3 — Token-based invitations with admin-returned accept token
**Decision:** invitations carry a sha256 token hash; the raw accept token is returned to the inviting
admin and used by the public `accept` endpoint. **Alternative rejected:** blocking on the notification
capability (021) to email the invitee — would stall the slice; the token fallback keeps invite→accept
end-to-end testable now and swaps to 021 delivery later. The raw token is never stored.

## D4 — Delegate role/status mutation to 008's account service
**Decision:** `changeRole`/`setStatus` call 008's `AuthService.assignRole`/`setMemberStatus`, which own
the role model, session revocation, rank checks, and account-status audit; this feature added
`createInvitedAccount`, `setMemberStatus`, `Account.activate/deactivate`, and `policy.canManageMembers`/
`canManageRole`. **Alternative rejected:** reimplementing role/status here — risks divergent authz and
double audit.

## D5 — Duplicate-invite dedup via partial-unique pending index
**Decision:** `(tenant_id, email) WHERE pending` partial-unique index plus a findPendingByEmail
short-circuit (and a race recovery on insert failure) guarantee at most one live pending invitation per
address; a time-expired pending is reconciled to `expired` so a fresh invite can be issued.
**Alternative rejected:** application-only dedup — loses to concurrent invites.

## D6 — Avatar as a URL until media ships
**Decision:** `avatarUrl` is a validated http(s) URL; media-backed object keys deferred to 013.
**Alternative rejected:** storing image bytes in Postgres — violates the no-blobs rule; URL is
forward-compatible with a media key.

## D7 — Erasure via 009 subject-data registry
**Decision:** a `UserProfilePiiAdapter` registers a provider + eraser with 009's `SubjectDataRegistry`
(this build refactored 009's provider arrays into the registry) so erasure scrubs profile PII and export
includes it (FR-015); audit/consent history survive. Erased subjects are refused profile read/write.
**Alternative rejected:** a bespoke erasure path inside this module — duplicates 009's data-rights flow.

## D8 — No privilege escalation (caught in adversarial review)
**Decision:** invite and role-change are both gated by `canManageRole`, so an admin cannot mint or assign
a role above their own rank; role/status changes also check the target's current rank and block
self-deactivation. This fixed a CRITICAL found in adversarial review (an org_admin could otherwise invite
a super_admin).
