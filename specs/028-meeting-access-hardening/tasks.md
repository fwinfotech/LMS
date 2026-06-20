T01 schema.prisma: extend JoinLink (passcodeHash, boundInviteeId, bindingConsumedByIdentityKey, bindingConsumedAt, reproofRequired); add MeetingInvitee, MeetingPasscode, MeetingHostGrant (append-only), ProcessedReproof; add MeetingHostGrantType enum + back-relations.
T02 Migration: prisma migrate dev --create-only --name 028_meeting_access_hardening; append no_update/no_delete triggers (audit_append_only) for meeting_host_grant + processed_reproof to migration.sql AND migrations-extra/append_only.sql; prisma migrate dev.
T03 shared/audit.ts: add MEETING_ACCESS_ACTIONS + MeetingAccessAction + union member; index.ts re-export; audit-recorder KNOWN_ACTIONS spread.
T04 meeting-access-events.ts: typed PII-free constructors.
T05 token.service.ts: optional bnd/pcr claims on sign/verifyMeetingJoinToken (additive, guarded).
T06 join-proof.port.ts + MockJoinProofAdapter; host-role-effect.port.ts + default (wraps MediaServerPort).
T07 passcode.service.ts (set/rotate/revoke/verify) + invitee-binding.service.ts (bind/enforce CAS).
T08 host-grant.service.ts (promote/transfer/revoke append-only, isHost read-model, resolveHost for the @Public path).
T09 join-links.service.ts verify(): insert passcode + binding gates; issue() optional params. join.controller + join-links.dto: thread passcode/proof; refusal audits.
T10 lobby.service.tryReadmission: re-proof gate after lock check; ProcessedReproof idempotency; reproof_succeeded/refused audit.
T11 media.mappers/media.service + HOST_ROLE_PORT: promoted grantee resolves HOST on mint/renew/getRoom.
T12 access.controller (orgs/:orgId/meetings/:meetingId/access, meeting:update/read) + host-grant.controller (@Public session/:meetingId/host) + dto.
T13 meetings.module / media.module wiring (ports, controllers, acyclic rebind); env.ts MEETING_PASSCODE_MIN_LEN + MEETING_REPROOF_ENABLED; error-codes.ts.
T14 access.spec.ts: US1–US4 accept+negatives, reconnect-no-bypass, append-only, tenant, audit completeness.
T15 Gate: pnpm --filter @repo/api openapi:emit && @repo/api-client generate; pnpm -r typecheck && lint && test && build.