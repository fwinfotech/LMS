# Quickstart: In-Meeting Moderation Controls (027)

How to exercise feature 027 against its REAL endpoints. The control plane is server-authoritative and commits WITHOUT a live SFU — the SFU mute/disconnect runs behind `MODERATION_MEDIA_PORT` (the `MockModerationMediaAdapter` records the calls; no live LiveKit in dev/tests). References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

All routes live under the `session` tag in the OpenAPI document.

- **Participant/host surfaces** (force-mute / unmute / eject; hand-raise raise / queue / decide / lower; abuse-report file) are `@Public()` — the host/participant `guest_session` or `meeting_host` JWT is verified IN-HANDLER and carried in the request body field `sessionToken` (the queue GET carries it as a Bearer header). Authorization is the service-layer default-deny: host token OR an ACTIVE `ASSISTANT` membership.
- **Staff abuse-review surface** is `@OrgScoped` under `/orgs/{orgId}` with a member session Bearer + `@RequirePermission('session:moderate')` (Owner/Admin org-wide, Host own-scope).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (Postgres.app — no Docker on this machine; see the local-db-setup memory).
- From repo root: `pnpm install` (regenerates the Prisma client via `postinstall`).
- `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 027_moderation
```
Adds the `AbuseReportCategory` / `AbuseReportState` / `HandRaiseState` enums, the `abuse_report` / `abuse_report_event` / `hand_raise_request` / `hand_raise_event` tables, the `EJECTED` value on `LobbyArrivalState`, and the four `ParticipantMediaState` moderation columns (`forceMutedAt`, `forceMutedByAccountId`, `ejectedAt`, `ejectedByAccountId`). The partial unique index `hand_raise_request_one_live_raise` and the append-only triggers (`abuse_report`, `abuse_report_event`, `hand_raise_event`) are hand-added in the migration tail + `prisma/migrations-extra/append_only.sql`. Verify it is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Regenerate the API contract + client

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The frontends consume `@repo/api-client` ONLY (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 3. Set up a live room (host + a participant)

Use the 002/003/004 flow to reach a live session: create a meeting, the host joins the media plane (mints the `meeting_host` token + creates the `MediaSession`), and a participant joins (arrives → admitted → connects → has a `guest_session` token + a `ParticipantMediaState` id). The test helpers `connectedHost(...)` and `joinParticipant(...)` (in `apps/api/test/media-helpers.ts`) wrap this and return `{ meeting, hostToken }` and `{ sessionToken, participantId }`.

## 4. Force-mute / unmute / eject (US1 — host/assistant only)

Happy path (host):
1. `POST /session/{meetingId}/moderation/force-mute` body `{ sessionToken: <hostToken>, participantId }` → **200** `{ participantId, connectionState, micMuted: true, forceMuted: true, ejected: false }`. The DB row has `micMuted=true`, `forceMutedAt` set, `forceMutedByAccountId` = the host; the mock SFU records one `forceMute` call; a `participantState` realtime delta is pushed.
2. Sticky-mute guard: the target calls the 004 self-update `PATCH /session/{meetingId}/me` `{ micMuted: false }` → **409 `FORCE_MUTED`** (a self-unmute cannot clear a host mute). The marker is unchanged.
3. `POST /session/{meetingId}/moderation/unmute` body `{ sessionToken: <hostToken>, participantId }` → **200** `{ forceMuted: false }`. `forceMutedAt` is cleared; the target may now self-unmute → **200**.
4. `POST /session/{meetingId}/moderation/eject` body `{ sessionToken: <hostToken>, participantId }` → **200** `{ ejected: true, connectionState: "DISCONNECTED" }`. The row goes `DISCONNECTED` (+ `ejectedAt`/`ejectedByAccountId`); the owning `LobbyArrival` flips to `EJECTED`; the mock SFU records one `forceDisconnect`; a `participantLeft` delta is pushed.

Guard / negative cases:
- **Default-deny (FR-001):** a non-host participant calls force-mute/eject → **403 `MODERATION_NOT_PERMITTED`**, and a `moderation.action_denied` audit row is recorded (carrying the attempted action + reason, never content).
- **Scope:** a foreign / unknown `participantId` (not in this session) → **404 `NOT_FOUND`**.
- **Ejected cannot rejoin a locked room (FR-003/SC-002):** eject the participant, lock the room (`POST /session/{meetingId}/lock` per feature 003), then the same identity re-arrives the lobby → **409 `ROOM_LOCKED`** (the readmission fast-path is closed for `EJECTED`, and the locked room refuses the fresh arrival).

## 5. Hand-raise / request-to-speak queue (US2)

Happy path:
1. Participant A: `POST /session/{meetingId}/hand-raises` body `{ sessionToken: <A> }` → **201** `{ handRaiseId, raiserParticipantId, state: "RAISED", raisedAt }`. A staff-only `handRaised` delta is pushed.
2. Participant B raises → **201**. The host reads `GET /session/{meetingId}/hand-raises` with `Authorization: Bearer <hostToken>` → **200** `{ meetingId, queue: [A, B] }` (FIFO, oldest first).
3. Host acknowledges A: `POST /session/{meetingId}/hand-raises/{handRaiseId}/decision` body `{ sessionToken: <hostToken>, decision: "ACKNOWLEDGE" }` → **200** `{ state: "ACKNOWLEDGED" }`. (`DISMISS` → `DISMISSED`.) A whole-room `handLowered` delta is pushed.
4. Raiser lowers their own hand: `POST /session/{meetingId}/hand-raises/{handRaiseId}/lower` body `{ sessionToken: <raiser> }` → **200** `{ state: "LOWERED" }`.

Guard / negative cases:
- **One live raise (FR-004):** A raises again while still `RAISED` → **409 `HAND_ALREADY_RAISED`** (the partial unique index). After lowering, A may raise again → **201**.
- **Staff-only queue:** a participant calls the queue GET → **200** with an EMPTY `queue` (a participant never sees others' raises).
- **Host-only decide:** a non-host participant calls the decision endpoint → **403 `MODERATION_NOT_PERMITTED`** + a recorded `moderation.action_denied`.
- **Self-lower only:** B tries to lower A's hand → **403 `MODERATION_NOT_PERMITTED`**.
- **Per-row CAS:** deciding/lowering an already-decided hand → **409 `HAND_NOT_RAISED`** (acting on one raise never touches another).
- **Must be connected:** a disconnected/unknown identity raising → **409 `NOT_CONNECTED`**.

## 6. Abuse reporting (US3)

File (participant, `@Public`):
1. `POST /session/{meetingId}/abuse-reports` body `{ sessionToken: <reporter>, category: "HARASSMENT", reportedParticipantId?, note? }` → **201** `{ reportId, category, reportState: "OPEN", createdAt }`. `category` is required (one of `HARASSMENT|HATE_SPEECH|SEXUAL_CONTENT|SELF_HARM|SPAM|OTHER`); `reportedParticipantId` is optional (omit for a general meeting report); `note` is optional free text (≤2000 chars).
   - The receipt NEVER echoes the note. The `moderation.abuse_reported` audit event carries `{ category }` only — never the note (FR-006). The staff realtime delta carries `{ reportId, category, createdAt }` — never the note.
   - The `abuse_report` row is **append-only**: a direct `UPDATE`/`DELETE` is refused by the DB trigger.

Review (staff, `@OrgScoped`, `session:moderate`):
2. `GET /orgs/{orgId}/abuse-reports?meetingId=...` with a member Bearer → **200** `{ reports: [...] }` (newest first). The reviewer SEES the note (shown for the review). Owner/Admin see org-wide; a HOST sees only reports for meetings they host.
3. `POST /orgs/{orgId}/abuse-reports/{reportId}/review` body `{ decision: "REVIEW" }` → **200** `{ reportState: "REVIEWING" }`. (`RESOLVE` → `RESOLVED`; `DISMISS` → `DISMISSED`.) Each transition APPENDS an `AbuseReportEvent` (the report row stays immutable; the current state is the latest event's `newState`) and audits `moderation.abuse_review_started` / `_resolved` / `_dismissed`.

Guard / negative cases:
- **Default-deny staff (FR-001):** a member without `session:moderate` (e.g. `PARTICIPANT`) calls the list → **403**.
- **Tenant isolation (SC-004):** another org's owner reviewing this report → **404 `NOT_FOUND`** (the route is scoped to org B's id; the report is not in org B). Org B's list never contains org A's report.

## 7. Run the gates (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm gate     # typecheck && lint && test && build && gate:security
```
Targeted spec files: `apps/api/test/us1-force-mute-eject.spec.ts`, `us2-hand-raise-queue.spec.ts`, `us3-abuse-report.spec.ts`, and `moderation-audit-catalog.spec.ts` (the audit-completeness + no-note-in-builders cross-check). The cross-cutting tenant-isolation backstop is `apps/api/test/tenant-isolation-matrix.spec.ts` (one row per org-scoped surface).
