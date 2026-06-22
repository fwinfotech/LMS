# Phase 0 Research: Meeting Access Hardening (028)

Every key design decision actually taken in the shipped feature is recorded here with a decision, rationale, and the alternative rejected. The spec's four pillars are the input; these R-items are the concrete technical resolutions the plan, data-model, and contracts build on. Grounded in the merged code under `apps/api/src/meetings/access`, `apps/api/src/lobby`, `apps/api/src/media`, and the 028 schema models.

Conventions reused (so we do not rediscover them):

- The 002 `JoinLink` is a jose JWT + a `JoinLink` row holding only the `tokenHash`; the DB row is re-checked on EVERY use (scope, window, revocation). 028 ADDS columns to that row and re-checks them in the same `verify()` path — the DB is authoritative, the token claim is a hint.
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; the API `AuditRecorder.KNOWN_ACTIONS` allowlist must include the new registry or every emit throws "Unknown audit action". Secrets are structurally excluded by the constructor shapes.
- Authorization: the admin plane uses the global `AuthGuard` → `PermissionsGuard` (`@RequirePermission` + `@OrgScoped`); the `@Public` media/lobby plane verifies the 002 session token in-handler and scopes by its `org` claim on the RAW `PrismaClient` (the 004/005/027 media split — a guest has no member request).
- Cross-feature seams are PORTS with a default adapter; a media↔meetings cycle is broken with a `@Global` registry self-registered at `onModuleInit` (the IntegrationEventBus precedent).

---

## R1 — Control-plane-first, media-effect-deferred — the overarching posture

**Decision.** Every access decision (passcode match, binding consume, re-proof, host promote/transfer) is made request-time and server-side; the AUTHORITATIVE role/state flips tonight (a passcode is enforced, a binding is consumed, a grant is recorded). The LIVE in-session SFU re-grant of an already-connected participant (so a promoted co-host's publish authority changes mid-call without a re-mint) is DEFERRED behind `HostRoleEffectPort` (default `NoopHostRoleEffectAdapter`, a non-connecting record-the-intent no-op). A promoted identity gains `HOST` on its NEXT credential mint / `getRoom` (proven by `access.spec.ts`: `before.selfRole = PARTICIPANT`, `after.selfRole = HOST`).

**Rationale.** Matches the 004/005 "control-plane-now / media-effect-later" precedent and the standing decision "no live SFU server in dev/tests". The grant ledger is the single source of truth; the credential reflects it deterministically. No behavior change when a live `LocalLiveKitAdapter` later swaps the port.

**Alternative rejected.** Wiring a live SFU update-participant call now — rejected: there is no live SFU in dev/tests, and the authoritative flip is sufficient for the contract; the live effect is a flagged follow-up that does not change the interface.

---

## R2 — DB-authoritative gates; the token `bnd`/`pcr` claims are HINTS only

**Decision.** `JoinLink.passcodeHash` and `JoinLink.boundInviteeId` (+ `bindingConsumedByIdentityKey`) on the DB row are AUTHORITATIVE. `JoinLinksService.verify()` reads `passcodeHash` and requires a sha256-match (`passcodeMatches`); `enforceBinding` runs the compare-and-set against `bindingConsumedByIdentityKey`. The token gained OPTIONAL additive claims `bnd` (boundInviteeId hint) and `pcr` (passcode-required hint) in `token.service.ts`, but they are convenience flags ONLY — the code branches on the DB columns, never the claims.

**Rationale.** Article X (server-authoritative; no client-trusted token claim authorizes). A leaked/forged token cannot assert "no passcode required" because the DB row decides. The additive, guarded claims keep the token backward-compatible (legacy tokens have neither claim) while giving the client a hint to prompt for a passcode.

**Alternative rejected.** Enforcing the passcode/binding from the signed token claims — rejected: a token is bearer-presentable and snapshot-at-issue; the DB row is the live, revocable truth (a rotation/revoke must take effect on the meeting, not require re-issuing every token).

---

## R3 — Passcode: sha256 hash, shown once, snapshot onto the link at issue

**Decision.** A per-meeting passcode lives in `MeetingPasscode` (`meetingId @unique` ⇒ at most one). The raw is enforced `>= MEETING_PASSCODE_MIN_LEN` (default 6, else `422 PASSCODE_TOO_SHORT`), shown once, and stored only as a **sha256** (`hashPasscode`). `setOrRotate` is a single-row upsert: first call creates; a later call rotates (new hash, `rotatedAt` set, `revokedAt` cleared). `withPasscode` on `createBinding` reads the meeting's then-active hash (`activeHashFor`) and SNAPSHOTS it onto the new link's `passcodeHash`, so a link minted before a rotation keeps the passcode active at its issue time (proven by the rotate test: the pre-rotation link still opens with the old passcode).

**Rationale.** sha256 is sufficient for a short-lived per-meeting gate that is verified by exact match (mirrors the 002 `tokenHash` style); the raw is never reproduced. The snapshot-onto-the-link model lets rotation affect future links without breaking in-flight ones, which is the observable behavior the test fixes.

**Alternative rejected.** (a) argon2id for the passcode — rejected: the credential-secret-grade hash (019) is for long-lived secrets; a per-meeting passcode is a low-entropy, short-lived gate verified by equality, and argon2 would add cost without a threat-model benefit here. (b) Reading the live `MeetingPasscode` hash at verify time instead of snapshotting — rejected: that would let a rotation silently break already-shared links, which the rotate invariant forbids.

---

## R4 — Link binding: enforce at REDEMPTION via compare-and-set (not at verify)

**Decision.** The single-identity binding gate is enforced at REDEMPTION (in `join.controller` after the guest/host identity is resolved), not inside `verify()`, because the redeemer's `resolvedIdentityKey` (`guest:<id>` / `acct:<id>`) is only known once the identity exists. `enforceBinding(linkId, key)` returns a `BindingOutcome` (`UNBOUND | CONSUMED | ALREADY | VIOLATION`): an unbound link is a no-op; the FIRST redeemer claims the binding via a conditional `updateMany WHERE bindingConsumedByIdentityKey = null` (so two concurrent first-redeemers cannot both win — the loser re-reads and resolves to `VIOLATION`); the SAME identity is `ALREADY` (idempotent); a DIFFERENT identity is `VIOLATION` → `403 LINK_BINDING_VIOLATION` (recorded `meeting_access.binding_violation`). The created `GuestIdentity` of a rejected second redeemer has no admitted arrival, so the refusal leaves no usable session.

**Rationale.** Article XII (idempotency; the CAS is the safe-concurrency primitive). Enforcing at redemption is the only correct point — identity-keying requires a resolved identity. The single re-check point (`enforceBinding`) keeps the anti-impostor logic in one place for both the HOST and PARTICIPANT join paths.

**Alternative rejected.** (a) Enforcing in `verify()` — rejected: no identity yet, so it could not key the binding. (b) A unique constraint on `(linkId, identityKey)` to claim the binding — rejected: the binding is to ONE identity, not a set; a conditional update on the single link row is the precise compare-and-set.

---

## R5 — Reconnect re-proof: a gate AFTER the lock check, exactly-once via an append-only ledger

**Decision.** The re-proof gate is inserted into `LobbyService.tryReadmission` AFTER the unchanged room-lock check, so a locked room refuses regardless of a valid proof (`409 ROOM_LOCKED` — no bypass, SC-002). `enforceReproof` is a null-guarded no-op when the global `MEETING_REPROOF_ENABLED` kill-switch is off or no reproof-required link governs the identity (legacy reconnects unaffected, FR-009). Otherwise it finds the governing link (a bound reproof-required link this identity consumed, else any unbound passcode-gated reproof-required link for the meeting), checks the `ProcessedReproof` ledger for a prior success (idempotent — honored without a fresh proof), then verifies the supplied proof via `JoinProofPort`; a missing/invalid proof → `403 REPROOF_REQUIRED` (recorded). A success appends exactly one `ProcessedReproof` row (`@@unique([joinLinkId, resolvedIdentityKey])`; a concurrent duplicate → P2002 caught as the no-op).

**Rationale.** Ordering the gate after the lock check is the explicit no-bypass invariant. Exactly-once via a unique-keyed append-only ledger is the established idempotency pattern (the 019 inbound ledger / billing precedent). The `JoinProofPort` seam keeps live identity step-up (OTP / re-auth) a follow-up that swaps the adapter without changing the interface.

**Alternative rejected.** (a) Re-proof BEFORE the lock check — rejected: a valid proof would then race the lock, allowing a bypass. (b) Re-deriving idempotency from the lobby arrival row — rejected: a dedicated `(joinLinkId, identityKey)` ledger is the precise exactly-once key and is tamper-evident (append-only).

---

## R6 — Host grant: append-only ledger, current-primary-host default-deny, supersession-as-append

**Decision.** Co-host promotion (`CO_HOST`) and host transfer (`PRIMARY_TRANSFER`) are recorded in the append-only `MeetingHostGrant` because the single `Meeting.hostAccountId` cannot represent multiple/transferred hosts. Authorization is to the CURRENT primary host (`requirePrimaryHost`): the 002 link host who has NOT been transferred away (`linkHostWasSuperseded` checks for a live `PRIMARY_TRANSFER` to someone else), OR the live holder of a `PRIMARY_TRANSFER` grant; a co-host is NOT a primary host. A non-host attempt → `403 HOST_ROLE_DENIED` (recorded). A transfer supersedes the acting host's prior live `PRIMARY_TRANSFER` in the same transaction via a conditional `updateMany WHERE supersededAt = null`; if that loses the race (already superseded) → `409 HOST_GRANT_CONFLICT`. The grant ledger's DB trigger refuses every DELETE and every UPDATE except the exactly-once supersession stamp.

**Rationale.** Article XIV (tamper-evident; supersession-as-append, not mutation). The current-primary-host check is least-privilege own-scope (FR-005). The conditional `updateMany` is the safe-concurrency stamp; the trigger backstops it at the DB level (SC-003). The grantee must be a live participant (`resolveGrantee` → 404) so authority cannot be granted to an absent identity.

**Alternative rejected.** (a) Mutating `Meeting.hostAccountId` on transfer — rejected: loses the history and cannot represent a co-host (parallel host). (b) Allowing a co-host to promote/transfer — rejected: that is privilege escalation; only the primary host holds grant authority.

---

## R7 — Media role resolution without a meetings↔media import cycle (the `@Global` registry)

**Decision.** Media role resolution must consult the MEETINGS-owned `MeetingHostGrant` ledger (a live grant → `HOST`), but `MediaModule` must not import `MeetingsModule` and vice-versa. So resolution is brokered through a `@Global` `HostRoleRegistry` (the bound `HOST_ROLE_PORT`, a singleton both modules inject without importing each other). `HostGrantService` IS the real `HostRolePort` delegate and self-registers at `onModuleInit`; until a delegate registers the registry returns `false` (the media plane resolves roles standalone, a never-promoted identity is never accidentally a host). `MediaService.effectiveRole` calls `HOST_ROLE_PORT.resolvesToHost(...)` at the ONE role-resolution point: if the base role is already `HOST` it returns; otherwise a live grant upgrades to `HOST` (FR-006 — no over-grant elsewhere).

**Rationale.** The `@Global` self-registration registry is the established cycle-break (the IntegrationEventBus precedent). The single resolution point keeps the grant→role mapping in exactly one place. The safe `false` default means the seam is non-invasive (media works before/without a delegate).

**Alternative rejected.** (a) Importing `MeetingsModule` into `MediaModule` — rejected: introduces the forbidden cycle. (b) Duplicating the grant read into the media plane — rejected: two sources of truth for "is this identity a host".

---

## R8 — Two surfaces: admin (`@OrgScoped`) vs in-call/reconnect (`@Public`); no new RBAC permission

**Decision.** Two controllers. The ADMIN plane (`AccessController`, `/orgs/:orgId/meetings/:meetingId/access/*`) is `@OrgScoped` + `TenantPrismaService` + `@RequirePermission('meeting:update' | 'meeting:read')` — Owner/Admin org-wide, a HOST own-scoped to their own meetings (resolved at the service layer by `hostScopeAccountId`); a foreign org/meeting is `404` by construction. The IN-CALL plane (`HostGrantController`, `/session/:meetingId/host/*`) and the reconnect path (`/lobby/arrivals`) are `@Public`: the 002 `meeting_host`/`guest_session` token is verified in-handler and scoped by its `org` claim on the RAW `PrismaClient`. NO new RBAC permission is added — passcode/binding writes reuse `meeting:update`, reads reuse `meeting:read`.

**Rationale.** Article VI (least privilege; reuse the matrix, no churn). The split mirrors how the 003/004 lobby/media surfaces serve guests who have no member request. Reusing `meeting:update`/`meeting:read` keeps the authorization model uniform and the gates green.

**Alternative rejected.** (a) A new `meeting:access:manage` permission — rejected: passcode/binding are meeting-update operations; adding a permission churns the six-role matrix for no new authority boundary. (b) Putting the in-call host-grant under `@OrgScoped` — rejected: a guest grantee/host has no `@OrgScoped` member request; the token-org-scoped RAW path is the established media-split mechanism.

---

## R9 — Audit emission for every transition, PII-free, through the unchanged recorder

**Decision.** Add `MEETING_ACCESS_ACTIONS` (14 actions) to `@repo/shared/src/audit.ts` + typed constructors in `apps/api/src/audit/meeting-access-events.ts` (the `*-events.ts` precedent), then spread it into `AuditRecorder.KNOWN_ACTIONS`. Every transition emits — passcode set/rotated/revoked/refused, binding created/consumed/violation, reproof required/succeeded/refused, host-grant promoted/transferred/denied/conflict. The constructor shapes structurally EXCLUDE the raw passcode, the raw join token, and the raw re-proof — they carry only ids/labels/state. The actor is a member account, a guest, or the system; each event stamps `organizationId` explicitly.

**Rationale.** Article XIV + FR-007: every trust-relevant access transition goes to the 009 hash-chained log through the unchanged `AuditRecorder`; no parallel store; no secret in the trail (`access.spec.ts` asserts the serialized events never contain the raw passcode).

**Alternative rejected.** (a) Recording only the successful transitions — rejected: the refusals (passcode_refused, binding_violation, reproof_refused, host_grant_denied/conflict) are the security-relevant signals and must be on the trail. (b) A separate access audit table — rejected: 009 owns audit integrity; no parallel audit store.

---

## R10 — Backward compatibility (FR-009) as a first-class invariant

**Decision.** Every new `JoinLink` column is nullable / `@default(false)`, and every new gate null-guards: `passcodeMatches(null, …) → true`; `enforceBinding` returns `UNBOUND` when `boundInviteeId` is null; `enforceReproof` is a no-op when no reproof-required link governs the identity or the kill-switch is off. A legacy passcode-less, unbound link with `reproofRequired = false` behaves exactly as before 028 (proven by the "legacy UNBOUND link is unaffected" test).

**Rationale.** Article I/XII (no silent breaking change). The feature is purely additive hardening — existing meetings/links keep working until a host opts into a passcode/binding/re-proof.

**Alternative rejected.** Making any gate default-on for existing links — rejected: would retroactively lock out already-shared legacy links; hardening is opt-in per meeting/link.
