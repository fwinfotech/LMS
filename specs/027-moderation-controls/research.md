# Phase 0 Research: In-Meeting Moderation Controls (027)

Every key design decision actually taken for the shipped feature is recorded here with its rationale and the alternative rejected. The decisions are drawn from `plan.md` and verified against the merged code under `apps/api/src/media/*` and the schema. No `NEEDS CLARIFICATION` remains.

Conventions discovered in the scaffold and reused (so we do not rediscover them):

- The media plane has TWO authorization shapes already: the `@OrgScoped` member surfaces (admin reads via `TenantPrismaService`) and the `@Public` participant/host surfaces (the 004/005 split — the controller is `@Public`, the **service verifies the 002 session token in-handler** via `TokenService` and scopes by the token's `org` claim through the RAW `PrismaClient`). Feature 027 reuses BOTH shapes.
- Append-only event ledgers use the 009 `audit_append_only()` Postgres trigger bound in `prisma/migrations-extra/append_only.sql` with a `to_regclass` guard (the `audit_event`/`consent_record` template).
- Cross-feature media side effects are PORTS with a default mock adapter (the 004 `MediaServerPort` `LocalLiveKitAdapter` — compute locally, never connect; the 005 revoke-stops-a-share-with-no-SFU precedent).
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; the API `AuditRecorder.KNOWN_ACTIONS` allowlist must spread the new registry or every emit throws "Unknown audit action". Secrets/PII are excluded structurally and scrubbed (`FORBIDDEN_KEY`).
- Realtime fan-out is behind `SESSION_REALTIME_PORT` with a Noop adapter + a test `RecordingSessionRealtimeAdapter`.

---

## R1 — Land in the existing `MediaModule`; no new module, no new import edge

**Decision.** All 027 code lands in `apps/api/src/media/*` (the existing `MediaModule`) — the moderation controller/service, hand-raise controller/service, abuse-report `@Public` + `@OrgScoped` controllers/service, the `MODERATION_MEDIA_PORT`, and the moderation DTOs. No new Nest module is created and no new import edge is added.

**Rationale.** The feature operates entirely on media-plane entities (`ParticipantMediaState`, `MediaSession`, the 003 `LobbyArrival`) and reuses the media plane's token-resolution + default-deny seam. A new module would have to import `MediaModule` (or duplicate its providers), creating an import edge and risking a DI cycle. Co-locating mirrors feature 005 (screen-share) almost verbatim and keeps the providers in one module (`media.module.ts` registers all four controllers + three services + binds the port).

**Alternatives rejected.** (a) A new `ModerationModule` importing `MediaModule` — rejected: a new import edge + cycle risk for zero isolation benefit; the entities are owned by the media plane. (b) Threading moderation into `MediaService` directly — rejected: would bloat the already-large 004 service; the services are kept separate but co-located.

---

## R2 — The control-plane vs media-effect split (server-authoritative, no live SFU)

**Decision.** Every moderation action commits its full state change + audit + realtime delta in the CONTROL PLANE, with NO live SFU required (FR-007). The actual SFU mute / `removeParticipant` is a BEST-EFFORT side effect behind `MODERATION_MEDIA_PORT` (`forceMute` / `forceDisconnect`), bound by default to `MockModerationMediaAdapter` (records the calls in `forceMutes[]` / `forceDisconnects[]`, never opens a connection). A live LiveKit `RoomServiceClient` binding is a flagged follow-up, gated on an env flag, NEVER required by the suite.

**Rationale.** The repo standing decision is "LiveKit self-hosted; no live server in dev/tests". A force-mute that only changed SFU state would be unauditable and untestable; making the DB row + audit + realtime delta authoritative means the guarantee (sticky mute, eject sticks) holds even if the SFU effect fails. Precedent: feature 005 revoke stops a share in the control plane with no live SFU effect. The mock records calls so a test can assert the media effect was *requested* (`us1-force-mute-eject.spec.ts` asserts `media.forceMutes.length === 1`).

**Alternatives rejected.** (a) Synchronous live SFU mute as the source of truth — rejected: not testable/auditable, blocks on a dead SFU. (b) No media port at all (control-plane only) — rejected: the live SFU effect is real product behavior; the port is the seam for the deferred live adapter.

---

## R3 — `@Public` participant/host surface with in-handler token verification (the 004/005 split)

**Decision.** The participant/host-facing surfaces (force-mute / unmute / eject; hand-raise raise / queue / decide / lower; abuse-report file) are `@Public()` controllers. The service verifies the 002 `guest_session` or `meeting_host` JWT IN-HANDLER (`ModerationService.resolvePrincipal` → `TokenService.verifyGuestSessionToken` / `verifyMeetingJoinToken`), resolves a `ModerationPrincipal` (org, meeting, occurrence, resolved identity key, accountId/guestIdentityId, `isHostToken`, audit actor), and scopes ALL reads/writes by the token's `org` claim through the RAW `@Inject(PRISMA)` client — never `TenantPrismaService`.

**Rationale.** A live participant holds a session token, not a member session — they have no `@OrgScoped` member request, so `TenantPrismaService` (which derives the tenant from the member request) cannot scope them. This is the exact 004/005 pattern. `resolvePrincipal` is owned by `ModerationService` and REUSED by `HandRaiseService` and `AbuseReportService` (no duplication of token logic).

**Alternatives rejected.** (a) `@OrgScoped` for the participant surfaces — rejected: a participant is not a member; there is no `:orgId` they own. (b) A new participant guard — rejected: the in-handler verify is the established media-plane idiom (no parallel auth code).

---

## R4 — Default-deny moderation: host token OR an ACTIVE ASSISTANT membership

**Decision.** Only a host token (`principal.isHostToken`) OR a host-delegated assistant may force-mute, unmute, eject, read the queue, or acknowledge/dismiss (FR-001). The assistant signal is an ACTIVE `ASSISTANT` `Membership` on the caller's account in this org (`ModerationService.callerIsAssistant` — a guest with no `accountId` is never an assistant). Any other caller is refused `403 MODERATION_NOT_PERMITTED` and the attempt is recorded `moderation.action_denied` (carrying the attempted action + `reason: 'not_permitted'`, never content). The hand-raise queue is additionally soft-denied on the wire: a non-moderator reads an EMPTY queue (never sees others' raises).

**Rationale.** Default-deny is the constitutional posture (Article VI). The media plane has no first-class assistant token, so a delegated assistant is modeled as the existing lobby `ASSISTANT` membership role — the live-delegation requirement becomes a role check at the service layer. Recording the refusal (not just throwing) satisfies "every trust-relevant transition is audited" and proves the default-deny (`us1-force-mute-eject.spec.ts` INV-DEFAULT-DENY asserts ≥2 `moderation.action_denied` rows).

**Alternatives rejected.** (a) Allow any participant to moderate — rejected: the core safety violation the feature exists to prevent. (b) A new `assistant_token` type — rejected: out of scope; the membership branch is the forward seam for a delegated assistant and the integration tests already prove host-can / guest-cannot. (c) Throw 403 without recording — rejected: an unrecorded refusal is an unaudited trust event.

---

## R5 — Sticky force-mute: a marker SEPARATE from self-controlled `micMuted`

**Decision.** A force-mute sets BOTH `micMuted=true` AND a SEPARATE `forceMutedAt` marker column (+ `forceMutedByAccountId`). The 004 self-update path (`MediaService.updateSelf`) refuses `micMuted:false` while `forceMutedAt !== null` → `409 FORCE_MUTED`. An `unmute` clears `forceMutedAt`/`forceMutedByAccountId` (the mic stays muted; self-control is restored). Idempotent.

**Rationale.** If a host mute reused only the self-controlled `micMuted`, the participant's next self-unmute would silently clear it (FR-002 explicitly forbids this). Keeping the host-mute marker SEPARATE makes the host the only actor who can lift it — the guard is a single `if` in `updateSelf`. Proven by `us1-force-mute-eject.spec.ts` INV-FORCE-MUTE-STICKY (self-unmute 409; unmute restores self-control).

**Alternatives rejected.** (a) Reuse `micMuted` alone for the host mute — rejected: a self-unmute would clear it. (b) A separate `mute_lock` table — rejected: an extra row/lookup for a boolean that belongs on the participant state; a nullable column is the minimal, additive change.

---

## R6 — Eject that *sticks*: DISCONNECTED + `LobbyArrival.EJECTED`, no auto-readmit

**Decision.** Eject runs in a transaction: the `ParticipantMediaState` row → `connectionState='DISCONNECTED'` (+ `ejectedAt`/`ejectedByAccountId`/`leftAt`/`droppedAt`), AND the owning `LobbyArrival` (by `lobbyArrivalId`, guarded `state='ADMITTED'`) → `EJECTED`. The 003 lobby readmission fast-path (`lobby.service.ts` `findLiveArrival`) returns `null` for an `EJECTED` last-arrival, so the identity is NEVER auto-readmitted; a fresh arrival to a LOCKED room is refused `ROOM_LOCKED` (the lock check runs first).

**Rationale.** An eject that only disconnected the media row would let the dropped-ADMITTED reconnect fast-path silently re-admit the ejected person. Flipping the arrival to `EJECTED` closes that fast-path (a deliberate removal). The conjunction (ejected → non-live AND locked → refuse) is the FR-003/SC-002 guarantee, proven end-to-end by INV-EJECTED-CANNOT-REJOIN-LOCKED. It is NOT a permanent ban: a fresh arrival to an UNLOCKED waiting room HOLDs as a new `WAITING` row (INV-EJECTED-NOT-AUTO-READMITTED).

**Alternatives rejected.** (a) Set `connectionState='DISCONNECTED'` only — rejected: the reconnect fast-path would re-admit. (b) A hard ban list — rejected: over-broad; the spec wants "cannot sneak back into a *locked* room", and a host should be able to re-admit a fresh arrival when the room is open.

---

## R7 — Hand-raise idempotency by a partial unique index (one live raise per identity)

**Decision.** "One live raise per identity per session" is enforced by a PARTIAL UNIQUE INDEX `hand_raise_request_one_live_raise ON (mediaSessionId, raiserResolvedIdentityKey) WHERE state = 'RAISED'` (hand-added in the migration — Prisma cannot express a partial unique). A concurrent/duplicate raise → Postgres `23505` → Prisma `P2002`, caught and mapped to `409 HAND_ALREADY_RAISED`. Each transition is a per-row CAS (`updateMany WHERE id AND state='RAISED'`; `count !== 1` → `409 HAND_NOT_RAISED`). Terminal rows are unconstrained, so raise → lower → raise repeats cleanly.

**Rationale.** Idempotency-by-uniqueness is the repo idiom (the lobby one-live-arrival index, the screen-share-request precedent) — it makes the duplicate-409 race-safe at the DB rather than via a read-then-write check. A FULL unique on `(mediaSessionId, identity)` would block a legitimate re-raise after a terminal row; the partial index (`WHERE state='RAISED'`) constrains only the LIVE state. Proven by INV-ONE-LIVE-RAISE (409) + "the SAME identity may raise again after lowering".

**Alternatives rejected.** (a) A read-then-create check — rejected: TOCTOU race; two concurrent raises could both pass. (b) A full unique index — rejected: blocks raise-after-terminal. (c) An app-level lock — rejected: the DB partial index is simpler and authoritative.

---

## R8 — Append-only abuse evidence; current review state is the latest event

**Decision.** `AbuseReport` is append-only DB-level (the 009 trigger refuses UPDATE/DELETE), so the FILED row is immutable evidence. The CURRENT review state is the **latest append-only `AbuseReportEvent.newState`** (`AbuseReportService.currentState`), not a rewrite of the report row. Staff review (`REVIEW`/`RESOLVE`/`DISMISS`) APPENDS an `AbuseReportEvent` (recording `previousState`→`newState`) and audits the transition; the report row's `reportState` column is a denormalized convenience that the trigger forbids re-writing. `AbuseReportEvent` and `HandRaiseEvent` are also append-only; `HandRaiseRequest` is intentionally MUTABLE (its lifecycle is a legitimate CAS update) and gets no trigger.

**Rationale.** A report is legal/safety evidence (DPDP) — it must be tamper-evident. Storing the review state as an append-only event sequence (rather than mutating the row) makes the full review history auditable and the evidence immutable. Proven by INV-APPEND-ONLY (update/delete reject) + INV-STAFF-REVIEW (event sequence `['OPEN','REVIEWING','RESOLVED']`).

**Alternatives rejected.** (a) Mutate `reportState` on the report row — rejected: the row is immutable evidence; the trigger refuses it. (b) A single mutable status column with no history — rejected: loses the tamper-evident review trail. (c) Trigger `hand_raise_request` too — rejected: its lifecycle is a legitimate update; only the event ledger needs to be append-only.

---

## R9 — Two abuse-report planes: `@Public` file, `@OrgScoped` staff review

**Decision.** Abuse reporting has TWO planes in one service. The `@Public` `file()` path: a connected participant files via the RAW `PrismaClient` scoped by the token org claim (the report row + the FILED event in one transaction). The `@OrgScoped` staff plane (`AbuseReportAdminController` under `/orgs/:orgId`): list + review through `TenantPrismaService`, gated by `@RequirePermission('session:moderate')`. HOST is own-scoped (filters to reports for meetings the host owns, via `hostScopeOf` → `actor.accountId`); Owner/Admin are org-wide.

**Rationale.** Filing is a participant action (no member session → `@Public` + in-handler token). Review is a staff action (member session → `@OrgScoped` + `TenantPrismaService`, the attendance precedent), so a foreign `:orgId`/`:reportId` is `NOT_FOUND` by construction (proven by INV-TENANT-ISOLATION). The HOST own-scope mirrors `attendance:manage` (a host sees their own meetings' reports only — INV "HOST own-scope").

**Alternatives rejected.** (a) Let any member list reports — rejected: violates least-privilege; staff need `session:moderate`. (b) A single `@Public` plane for both file and review — rejected: review is a staff action that must be tenant-scoped and permission-gated.

---

## R10 — RBAC: grant the reserved `session:moderate` to {Owner, Admin, Host}; mutating, not privileged

**Decision.** `session:moderate` (previously reserved-but-ungranted) is granted to OWNER + ADMIN (org-wide) and HOST (own-scope — the `attendance:manage` shape). It is added to `MUTATING_PERMISSIONS` (a review transition mutates report state). It is NOT `PRIVILEGED` (no MFA step-up — a Host holds it own-scope, the `attendance:manage`/`session:moderate` precedent). The AUDITOR does NOT hold it. `packages/shared/src/rbac.test.ts` `EXPECTED_MATRIX` + the Session-permissions describe block were updated (the shared suite stays green).

**Rationale.** Reusing the single RBAC matrix (Article VI/XI) means the staff review surface authorizes identically to every other org-scoped surface — no parallel authz. Marking it mutating but not privileged matches the host-own-scope precedent; keeping it off AUDITOR preserves the Auditor read-only invariant. The participant `@Public` surfaces need NO permission (they self-authorize via the session token + the default-deny host/assistant check).

**Alternatives rejected.** (a) Reuse `session:read` for the staff list (the plan's no-new-permission fallback) — rejected during implementation in favor of a dedicated permission so list/review can't be done by a mere reader, and so the mutating-review path is explicitly modeled. (b) Make it PRIVILEGED (MFA) — rejected: a Host holds it own-scope (the attendance precedent); MFA would over-gate routine in-call moderation. (c) Grant it to AUDITOR — rejected: review mutates state; the Auditor stays read-only.

---

## R11 — Realtime fan-out: reuse `participantState`/`participantLeft`; add staff-scoped hand/abuse deltas

**Decision.** `SESSION_REALTIME_PORT` is extended minimally: force-mute reuses `participantState` (the mute is broadcast); eject reuses `participantLeft`; a hand-raise pushes a STAFF-only `handRaised`; a decide/lower pushes a whole-room `handLowered` (carries no PII); an abuse report pushes a STAFF-only `abuseReported` (`{ reportId, category, createdAt }` — NEVER the note). The Noop adapter, the gateway, and the test `RecordingSessionRealtimeAdapter` (in `media-helpers.ts`) were updated.

**Rationale.** Reusing the existing mute/leave deltas avoids new client surface for the most common effects. The hand-raise queue and abuse report are host/staff concerns, so their deltas are staff-scoped on the wire (default-deny) — a participant never learns of others' raises or any report. The note is structurally absent from the abuse delta.

**Alternatives rejected.** (a) Broadcast hand-raises to everyone — rejected: a participant reading the queue must see an empty list (FR-004 default-deny). (b) Put the report category-and-note in a whole-room delta — rejected: PII + a non-staff concern.

---

## R12 — Audit: a 12-action registry + typed PII-free builders; `note` omitted structurally

**Decision.** `MODERATION_ACTIONS` (12 strings) is added to `@repo/shared/src/audit.ts` (+ the `ModerationAction` type + the action union), re-exported in `index.ts`, and spread into `AuditRecorder.KNOWN_ACTIONS`. Typed constructors live in `apps/api/src/audit/moderation-events.ts` (the `*-events.ts` precedent), carrying ids / category / reason / before-after state ONLY. The abuse-report `note` is NEVER a parameter of any builder — it is omitted STRUCTURALLY (the `FORBIDDEN_KEY` scrub does not catch a `note` key, so it must never be passed in). The actions:

```
moderation.force_muted | unmuted | ejected
moderation.hand_raised | hand_acknowledged | hand_dismissed | hand_lowered
moderation.abuse_reported | abuse_review_started | abuse_resolved | abuse_dismissed
moderation.action_denied            (default-deny refusal; carries attemptedAction + reason)
```

**Rationale.** Article XIV: every trust-relevant transition goes to the 009 hash-chained log via the established `AuditRecorder`; the `KNOWN_ACTIONS` allowlist prevents a silent gap. Omitting `note` structurally (rather than relying on the scrub) is the strongest PII guarantee — proven by `moderation-audit-catalog.spec.ts` INV-NO-NOTE-IN-BUILDERS (a poison `note` fed through every builder never lands on the event) + the catalog-completeness cross-check (every action is produced by a constructor AND is in `KNOWN_ACTIONS`).

**Alternatives rejected.** (a) Rely on the `FORBIDDEN_KEY` scrub to drop `note` — rejected: the scrub doesn't catch `note`; structural omission is safer. (b) A separate moderation audit table — rejected: no parallel audit store; 009 owns integrity. (c) Audit the action without recording the default-deny refusal — rejected: the refusal is itself a trust event (`moderation.action_denied`).
