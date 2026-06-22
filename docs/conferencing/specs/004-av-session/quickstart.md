# Quickstart: Audio/Video Session Experience (feature 004)

How to build, run, and verify feature 004 locally — **without a live SFU**. The
`MediaServerPort` default adapter computes media tokens locally
(`livekit-server-sdk`) and never connects; all tests mock at the port/SDK
boundary, so the quality gates pass with no running media server.

Prerequisites: the repo bootstrap is done (`pnpm install` at root), the Postgres
17 dev container `videomeet-pg` is up at
`postgresql://videomeet:videomeet@localhost:5434/videomeet`, and features 001–003
are present on this branch (they are — 004 builds on them).

---

## 1. Install new dependencies

```bash
# Backend SFU token mint (pure JS, server-side only).
pnpm --filter @repo/api add livekit-server-sdk
# Frontend media client SDK (manages media streams; NOT via TanStack Query).
pnpm --filter @repo/web add livekit-client
# (apps/admin only needs the observation read — no media client SDK there.)
```

`socket.io` / `@nestjs/platform-socket.io` / `@nestjs/websockets` (backend) and
`socket.io-client` (web) are already present (used by 003) — no install needed.

## 2. Environment

Append to `apps/api/.env` (and `.env.example`) — all have safe dev defaults so
boot does not require a live SFU:

```bash
# --- Audio/video session (feature 004) ---------------------------------------
# In-region SFU URL + API credentials. EMPTY in dev/test ⇒ the default adapter
# computes tokens locally and never connects (serverUrl returned as null).
LIVEKIT_URL=""
LIVEKIT_API_KEY=""
LIVEKIT_API_SECRET=""
# Short media-credential lifetime (seconds). Renewal re-mints for the still-entitled.
MEDIA_TOKEN_TTL_SEC=300
# Bounded auto-reconnect window: within this, presence is preserved; after it,
# the participant is DISCONNECTED and LobbyArrival.droppedAt is set (R9, FR-017/FR-018).
MEDIA_RECONNECT_WINDOW_SEC=60
# Sustained-low-bandwidth duration before the client forces audio-first (R3, FR-015).
MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC=8
# Mount the socket.io /session gateway? false ⇒ REST poll only (tests use false +
# a recording SessionRealtimePort adapter). Reuses JWT_SECRET — no new secret.
SESSION_REALTIME_ENABLED=true
```

Validated by the Zod env loader (`apps/api/src/config/env.ts`); boot fails fast
with a clear message if malformed. `LIVEKIT_*` empty is valid (dev/test). The
LiveKit token is treated as a secret: redacted in logs (Article XIII).

## 3. Migrate the database

```bash
pnpm --filter @repo/database migrate:dev -- --name media_session
```

Adds `MediaSession`, `ParticipantMediaState`, and enums `MediaRoomMode`,
`MediaConnectionState`, `MediaParticipantRole` (additive — see
[data-model.md](./data-model.md)). The generated client + `@repo/database`
re-exports update automatically (`postinstall`). No `migrations-extra` SQL for
004.

## 4. Regenerate the API contract + client

```bash
pnpm --filter @repo/api openapi:emit          # OpenAPI 3.1 → apps/api/openapi.json
pnpm --filter @repo/api-client generate       # → packages/api-client/src/schema.ts (committed)
```

Run after the control endpoints exist; the committed `schema.ts` is what web/admin
consume (Article XIX).

## 5. Run the gates (all green before any merge — Article XVIII)

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
```

---

## 6. Exercise the happy path locally (control plane, no live media)

The control plane is fully exercisable without media. End-to-end via HTTP:

1. **Create org + meeting + join link** (features 001/002) — see those
   quickstarts; obtain a host link and a participant link.
2. **Participant joins + is admitted** (003): `POST /join/participant` → guest +
   `guestToken`; `POST /lobby/arrivals` with that token; host admits via
   `POST /orgs/:orgId/meetings/:meetingId/lobby/arrivals/:id/admit` (or OPEN
   policy auto-admits). Poll `GET /lobby/arrivals/me` until
   `state: "ADMITTED"` and `mediaHandoff` is non-null — **this is the 004
   precondition**.
3. **Mint a media credential** (004): `POST /session/media-token` with the
   participant's `guestToken`. Expect `201` with `mediaToken`, `roomName`,
   `participantRole: "PARTICIPANT"`, `capabilities.canPublish: true`,
   `serverUrl: null` (dev), `mode`. A `ParticipantMediaState` row appears
   (`CONNECTING`) and an audit `media.credential_issued` is recorded.
4. **Confirm connected** (004): `POST /session/:meetingId/connect`
   `{ sessionToken: guestToken }` (optionally `{ hasMicCapability:false }` for a
   listen-only participant) → `200` with the caller's roster entry now
   `CONNECTED`; a `session:participant_joined` delta is published (no audit). This
   is what makes the participant a live roster member (and a precondition for
   self-control below).
5. **Read the room** (004): `GET /session/:meetingId/room` (Bearer guestToken) →
   active `mode` + `roster`.
6. **Self-control** (004): `PATCH /session/:meetingId/self`
   `{ sessionToken, micMuted:false }` → the caller's roster entry flips; a
   `session:participant_state` delta is published (no audit).
7. **Host sets the mode** (004): host mints + connects with the host link token; then
   `POST /session/:meetingId/mode` `{ sessionToken: hostToken, mode: "CLASS" }`
   → `200` with `previousMode`/`mode`; audit `media.mode_changed`; a
   `session:mode_changed` delta broadcasts.
8. **Leave** (004): `POST /session/:meetingId/leave` `{ sessionToken }` → `204`;
   the participant is `DISCONNECTED` and `LobbyArrival.droppedAt` is set.
9. **Rejoin proves the 003 loop**: `POST /lobby/arrivals` again with the same
   token → 003 fast-paths to `READMISSION` (because `droppedAt` is set), then
   re-mint a media token. (This is the R9 owned-capability proof.)

Frontend: run `pnpm --filter @repo/web dev`, open `/join/:joinToken` → the
participant lands on `/lobby/waiting`; once admitted, the app navigates to
`/session/:meetingId/prejoin` (device test) → `/session/:meetingId` (the room).
With no `serverUrl` (dev), the room renders controls/roster/mode against the
control plane and shows a "media plane unavailable in this environment" notice
instead of live tiles.

---

## 7. Test matrix (Vitest — Article XV; critical paths have negative cases)

API black-box specs in `apps/api/test/` (booted Nest app via `helpers.ts`; the
SFU mocked at `MediaServerPort`; `SESSION_REALTIME_PORT` overridden with a
recording adapter — no socket opened):

| Spec | Proves | SC |
|---|---|---|
| `us1-media-join.spec.ts` | Admitted participant mints a token + connects; devices/role honored; audio-only entry without camera. | SC-001, SC-014 |
| `us2-self-control-state.spec.ts` | Self mute/camera flips the caller's row + publishes a delta; mid-session joiner snapshot shows correct current state; **no participant can change another's row**. | SC-002, SC-003 |
| `us3-reconnect-degrade.spec.ts` | Reconnect within the window preserves presence (`RECONNECTING→CONNECTED`); window elapse → `DISCONNECTED` + rejoin offered; audio-first state set under sustained low bandwidth; **not disconnected for bandwidth alone**. | SC-004, SC-005 |
| `us4-room-mode.spec.ts` | Host sets each of the 5 modes (recorded old→new); **non-host attempt denied + recorded**; concurrent changes resolve LWW (converge). | SC-008 |
| `us6-admission-gated-access.spec.ts` | **Non-admitted mint refused** (no credential, recorded); admitted gets short-lived token; **expired token cannot obtain new access**. | SC-009 |
| `us6-role-scoped-grant.spec.ts` | Observer credential = subscribe-only (`canPublish:false`); observer control attempt to publish rejected. | SC-009 |
| `media-capacity-seam.spec.ts` | With a configured cap, the over-limit join is refused `MEDIA_CAPACITY_REACHED`; with no cap, joins proceed. | SC-013 |
| `media-tenant-isolation.spec.ts` | No media session / roster / mode / credential of one org is reachable or actionable by another across every surface. | SC-011 |
| `media-audit-coverage.spec.ts` | The 4 trust actions appear in the audit trail with actor/target/before-after/correlation; self-mute & layout emit **no** audit. | SC-010 |
| `media-droppedat-readmission.spec.ts` | Drop a media participant → `ParticipantMediaState.droppedAt` + `LobbyArrival.droppedAt` set → a fresh 003 `beginWaiting` fast-paths to `READMISSION`. | FR-027, R9 |
| `session-reconcile.spec.ts` | The sweeper reconciles a stale (no-heartbeat) participant to `DISCONNECTED` within the window bound; no phantom remains. | SC-012 |

Frontend specs (`apps/web/src/pages/session/session.test.tsx` + hook tests) — RTL
+ MSW (handlers from the OpenAPI contract) + the `livekit-client` mocked at the
module boundary (no real media, no socket):

- Pre-join device test renders camera preview + live mic level + speaker test and
  persists device selection into the room (SC-001, SC-014).
- Mute/camera toggles reflect locally + render others' state from a delta (SC-002).
- Personal grid↔active-speaker switch affects only this viewer; active-speaker is
  debounced; silence shows a sensible default (SC-007).
- Quality indicator renders own + (host) per-participant quality (SC-006), with a
  non-color cue (WCAG 2.2 AA) and keyboard-operable controls.
- `403 NOT_ADMITTED` routes back to the lobby; `409 MEDIA_CAPACITY_REACHED`
  shows the capacity notice (typed-error handling).
- All session strings present in `en` + `hi` locales (i18n).

> Tests run with `SESSION_REALTIME_ENABLED=false` (recording realtime adapter)
> and an empty `LIVEKIT_*` (local token mint). No external service is contacted;
> the gates need no SFU, Redis, or socket server.
