# Requirements Checklist: Meeting Access Hardening (028)

**Purpose:** map every functional requirement (FR) and success criterion (SC) in [spec.md](../spec.md) to its SHIPPED status and the loudly-named safety-invariant test(s) that prove it. This is reverse-documentation: the feature is built + merged; every item is **DONE**.

Primary invariant suite: [`apps/api/test/access.spec.ts`](../../../apps/api/test/access.spec.ts) (helpers: `apps/api/test/access-helpers.ts`, `lobby-helpers.ts`, `media-helpers.ts`). Audit catalog backstop: `apps/api/test/access-audit-catalog.spec.ts`. Cross-cutting tenant backstop: the `ISOLATION_MATRIX` in `apps/api/test/tenant-isolation-matrix.spec.ts`.

## Functional Requirements

- [x] **FR-001** — at most one active passcode per meeting; raw shown once, only sha256 stored.
  - Shipped: `MeetingPasscode.meetingId @unique` (`schema.prisma`); `PasscodeService.setOrRotate` single-row upsert; `hashPasscode` (sha256); the response (`PasscodeStateDto`) never returns the raw.
  - Proof: `access.spec.ts` › "rotate invalidates the OLD passcode; revoke removes the gate entirely"; "a too-short passcode is refused (422 PASSCODE_TOO_SHORT)".

- [x] **FR-002** — `verify` enforces the passcode against the JoinLink-row `passcodeHash` (DB-authoritative); token claims are hints only.
  - Shipped: `JoinLinksService.verify(..., { passcode })` + `passcodeMatches` reads `link.passcodeHash`; `token.service.ts` `pcr`/`bnd` are HINT claims only.
  - Proof: `access.spec.ts` › "a passcode-gated link refuses a join WITHOUT or with a WRONG passcode (403), and ACCEPTS the correct one" → `403 PASSCODE_INVALID` / `201`.

- [x] **FR-003** — a bound link is consumed by its first redeeming `resolvedIdentityKey` (compare-and-set); a different identity is refused.
  - Shipped: `JoinLinksService.enforceBinding` (conditional `updateMany WHERE bindingConsumedByIdentityKey = null`); `join.controller` records `binding_consumed` / refuses `403 LINK_BINDING_VIOLATION`.
  - Proof: `access.spec.ts` › "the FIRST identity redeems a bound link; a SECOND distinct identity is REFUSED (403 LINK_BINDING_VIOLATION)".

- [x] **FR-004** — guest reconnect re-proves when the originating link required it, AFTER the unchanged room-lock check; re-proof is exactly-once.
  - Shipped: `LobbyService.enforceReproof` (called after the lock check in `tryReadmission`); `ProcessedReproof @@unique([joinLinkId, resolvedIdentityKey])`; `JoinProofPort`.
  - Proof: `access.spec.ts` › "a dropped guest must re-prove before the fast-path re-admits; WRONG/MISSING proof → 403 REPROOF_REQUIRED; a valid proof re-admits"; "re-proof is IDEMPOTENT … (exactly-once)".

- [x] **FR-005** — co-host/transfer authorized to the current primary host (or owner/admin) and recorded in the append-only `MeetingHostGrant`.
  - Shipped: `HostGrantService.requirePrimaryHost` (link host not transferred away, or live `PRIMARY_TRANSFER` holder) → else `403 HOST_ROLE_DENIED`; `promoteCoHost`/`transferPrimary` append grants.
  - Proof: `access.spec.ts` › "a NON-host attempt to promote is DENIED (403 HOST_ROLE_DENIED, default-deny)"; "transfer SUPERSEDES … and a re-transfer of the superseded grant → 409".

- [x] **FR-006** — a live `MeetingHostGrant` resolves the grantee to `MediaParticipantRole.HOST` at the single role→grant mapping; no over-grant elsewhere.
  - Shipped: `HostGrantService.resolvesToHost` (active grant) via the `@Global` `HOST_ROLE_PORT`; `MediaService.effectiveRole` is the ONE place a grant becomes `HOST`.
  - Proof: `access.spec.ts` › "the primary host promotes a co-host … the promoted participant then RESOLVES HOST on their next credential" (`before.selfRole = PARTICIPANT`, `after.selfRole = HOST`, re-mint `participantRole = HOST`).

- [x] **FR-007** — every transition audited PII-free through the existing `AuditRecorder`.
  - Shipped: 14 `MEETING_ACCESS_ACTIONS` + `meeting-access-events.ts` constructors (ids/labels/state only); spread into `AuditRecorder.KNOWN_ACTIONS`.
  - Proof: `access.spec.ts` › "every access transition is AUDITED PII-free (no passcode/token/proof in the payload)" (asserts the serialized events never contain the raw passcode); `access-audit-catalog.spec.ts`.

- [x] **FR-008** — tenant isolation: every row `organizationId`; every query scoped; cross-org → 404.
  - Shipped: `organizationId` on all four models + the `JoinLink` columns; admin plane via `TenantPrismaService`; `@Public` plane scoped by the token `org` claim.
  - Proof: `access.spec.ts` › "a foreign org cannot set a passcode on another org's meeting (404)"; "a HOST is own-scoped — cannot set a passcode on a meeting they do not host (404)".

- [x] **FR-009** — backward compatible: existing passcode-less/unbound links keep working.
  - Shipped: all new `JoinLink` columns nullable / `@default(false)`; `passcodeMatches(null) → true`; `enforceBinding` → `UNBOUND`; `enforceReproof` null-guarded no-op.
  - Proof: `access.spec.ts` › "a legacy UNBOUND link is unaffected — any identity may redeem (backward-compat, FR-009)".

## Success Criteria

- [x] **SC-001** — no identity can use a bound link belonging to another identity (US2 negative passes).
  - Proof: `access.spec.ts` › the `LINK_BINDING_VIOLATION` invariant.

- [x] **SC-002** — no reconnect bypasses room lock or the queue via re-proof (US3 invariant passes).
  - Proof: `access.spec.ts` › "a LOCKED room refuses a reconnect REGARDLESS of a valid proof (no bypass, SC-002)" → `409 ROOM_LOCKED`.

- [x] **SC-003** — no non-host can promote/transfer (default-deny passes); the host-grant ledger is tamper-evident (append-only trigger rejects update/delete).
  - Proof: `access.spec.ts` › "a NON-host attempt … is DENIED (403)"; "MeetingHostGrant is APPEND-ONLY — a raw UPDATE … and a DELETE are REFUSED at the DB level"; "ProcessedReproof is APPEND-ONLY — UPDATE/DELETE refused at the DB level". Triggers: `migrations-extra/append_only.sql` (`meeting_host_grant_append_only`, `processed_reproof_no_update`/`_no_delete`).

- [x] **SC-004** — gate-green: typecheck + lint + test + build; openapi + api-client regenerated.
  - Proof: the merged commit passed `pnpm gate`; the contract was regenerated (`packages/api-client/src/schema.ts` committed). The full roadmap (020–041) is gate-green per the build report.

## Content Quality

- [x] No implementation leakage in the SPEC's FR/SC (behavior only; mechanism nouns like sha256/append-only are the standing-decision deliverable contract).
- [x] Requirements testable and unambiguous — each FR maps to ≥1 loudly-named `access.spec.ts` invariant.
- [x] Success criteria measurable — each SC is a pass/fail invariant (403/404/409 outcomes, append-only DB rejection, role resolution).

## Notes (reverse-documentation)

- 028 introduces NO new RBAC permission (reuses `meeting:update`/`meeting:read`) and NO new `@Cron` sweeper — confirmed against `apps/api/src/meetings/access/*` and the module wiring.
- DEFERRED (flagged, not dropped) per spec/plan and confirmed mock-only in code: live SFU in-session re-grant (`HostRoleEffectPort` → `NoopHostRoleEffectAdapter`); live identity step-up for re-proof (`JoinProofPort` → `MockJoinProofAdapter`); passcode auto-expiry sweeper (not built).
- The link's `passcodeHash` is a SNAPSHOT of the meeting passcode at link-issue time (not a live read), so rotation/revoke does not retroactively break already-issued links — this is the observable behavior the rotate invariant fixes (a judgement-relevant nuance grounded in `InviteeBindingService.createBinding` + `activeHashFor`).
