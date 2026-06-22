# Feature Spec: 028 — Meeting Access Hardening

## Summary
Hardens meeting entry against link leakage, impostors, and reconnect-based bypass, and adds shared in-call host authority. Four pillars on the 002/003/004 seams: (US1) per-meeting PASSCODE; (US2) per-invitee LINK BINDING (a join link bound to one invitee — anti-leak/anti-impostor); (US3) guest reconnect RE-PROOF (a reconnecting guest re-proves identity; no lock/queue bypass); (US4) CO-HOST / promote-to-host / host-transfer.

## User Stories
- US1 Passcode: a host sets/rotates/revokes a per-meeting passcode; a joiner (host or participant) must present it; the DB-stored hash is authoritative; wrong passcode → refused + audited. AS: set→join-with-passcode succeeds; join-without/with-wrong → 403; rotate invalidates the old; revoke removes the gate.
- US2 Link binding: a host issues a join link bound to one named invitee; the FIRST redeeming identity consumes the binding; a SECOND distinct identity on that link is refused (anti-impostor) and a forwarded link is therefore single-identity (anti-leak). AS: A redeems→ok; B on A's bound link → 403 LINK_BINDING_VIOLATION; unbound legacy links unaffected.
- US3 Reconnect re-proof: a guest who was admitted then dropped must re-present the passcode/binding proof before the reconnect fast-path re-admits; a locked room still refuses regardless of proof; re-proof is idempotent. AS: dropped guest re-proves→readmitted; wrong proof→403 REPROOF_REQUIRED; locked room→ROOM_LOCKED even with valid proof (no bypass).
- US4 Co-host/transfer: the primary host promotes a participant to co-host or transfers primary host; the promoted identity gains HOST media role on next credential; a non-host attempt is denied; the grant ledger is append-only and audited. AS: host promotes→co-host mints HOST; non-host promotes→403 HOST_ROLE_DENIED; transfer→new host gains, old host loses; re-transfer of superseded grant→409.

## Functional Requirements
FR-001 A meeting MAY have at most one active passcode (MeetingPasscode, meetingId unique); raw shown once, only sha256 hash stored.
FR-002 JoinLinksService.verify MUST enforce the passcode against the JoinLink-row passcodeHash (DB-authoritative) when set; token claims are hints only.
FR-003 A bound JoinLink is consumed by its first redeeming resolvedIdentityKey (compare-and-set); a different identity is refused.
FR-004 Guest reconnect (tryReadmission) MUST re-prove when the originating link required it, AFTER the unchanged room-lock check; re-proof is exactly-once.
FR-005 Co-host/transfer MUST be authorized to the current primary host (or owner/admin) and recorded in the append-only MeetingHostGrant.
FR-006 A live MeetingHostGrant MUST resolve the grantee to MediaParticipantRole.HOST at the single role→grant mapping; no over-grant elsewhere.
FR-007 Every transition is audited PII-free (no passcode/token/proof in payload) through the existing AuditRecorder.
FR-008 Tenant isolation: every row organizationId; every query scoped; cross-org → 404.
FR-009 Backward compatible: existing passcode-less/unbound links keep working.

## Success Criteria
SC-001 No identity can use a bound link belonging to another identity (US2 negative passes).
SC-002 No reconnect bypasses room lock or the queue via re-proof (US3 invariant passes).
SC-003 No non-host can promote/transfer (default-deny passes); the host-grant ledger is tamper-evident (append-only trigger rejects update/delete).
SC-004 Gate-green: typecheck+lint+test+build; openapi + api-client regenerated.

## Assumptions / Deferrals
- Live SFU re-grant propagation (in-session publish-authority change for a promoted co-host) is DEFERRED behind HostRoleEffectPort/MediaServerPort (mock now) — the 004/005 control-plane-now/media-effect-later precedent. The authoritative role flips tonight; live propagation is a follow-up.
- No new RBAC permission (reuses meeting:update/meeting:read) and no new @Cron sweeper.
- Live identity step-up for re-proof (beyond re-presenting the passcode/binding) is behind the unchanged JoinProofPort.