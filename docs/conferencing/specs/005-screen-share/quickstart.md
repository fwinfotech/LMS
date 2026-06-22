# Quickstart: Screen Sharing & Visual Collaboration (feature 005)

How to exercise feature 005 locally and verify it against its acceptance criteria
**without a live SFU**. The control plane (permission, request/grant, one-active-
share, spotlight, records) runs and is fully testable; the media plane (screen
capture + share-track publish) is mocked at the `lib/livekit` boundary, so no real
screen is captured in dev/tests. This feature **extends feature 004** — the
`/session` gateway, the media credential, and the reconcile sweeper are shared.

Prerequisites: features 001–004 are in place; Postgres 17 dev DB is up
(`postgresql://videomeet:videomeet@localhost:5434/videomeet`, container
`videomeet-pg`); `pnpm install` has run.

---

## 1. Database — additive migration

```bash
# from repo root
pnpm --filter @repo/database migrate:dev -- --name screen_share
```

Adds `ScreenShareState`, `ScreenShareGrant`, `ScreenShareEvent` and enums
`ScreenSharePermissionMode`, `ScreenShareContentType`, `ScreenShareEventType`
(see [data-model.md](./data-model.md)). The generated client regenerates on
`postinstall`. `MediaSession`/`ParticipantMediaState` (004) are unchanged. No
non-declarative SQL is required for 005.

Confirm the new models/enums are re-exported from `@repo/database` and that
`ScreenShareState`/`ScreenShareGrant`/`ScreenShareEvent` were added to
`TENANT_OWNED_MODELS` (`packages/database/src/tenant.ts`).

## 2. Environment

Add to `apps/api/.env` (and `.env.example`) — both have safe defaults, so dev works
with none set:

```bash
SCREEN_SHARE_MAX_CONCURRENT=1     # one active share at MVP (FR-016); raise later for N>1
SCREEN_SHARE_AUTO_SPOTLIGHT=false # raise presenter to spotlight on share-start (FR-018) — off by default
```

The SFU stays mocked: `LIVEKIT_URL` empty ⇒ `serverUrl` is `null` ⇒ the client
renders "media plane unavailable" and never opens a real capture/publish (the 004
behavior). `SESSION_REALTIME_ENABLED=false` in tests so no socket opens.

## 3. Contract regeneration (Article XI/XIX)

After the API endpoints exist, regenerate + commit the client:

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first
```

This refreshes `packages/api-client/src/schema.ts` (committed) with the new
`/session/.../share*` operations so web/admin consume them through `@repo/api-client`
only. MSW handlers for the web tests are generated from the same OpenAPI document.

## 4. Quality gates (must be green before the stage reports success)

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
```

---

## 5. Exercise the control plane (no live media)

All share-control endpoints extend `/session` (the 004 base). Use the same
`guest_session` / `meeting_host` token used to mint the 004 media credential
(obtain it via the 003 admission → 004 `POST /session/media-token` flow). Examples
use the host token for `<HOST_TOKEN>` and an admitted participant token for
`<PARTICIPANT_TOKEN>`; `<MID>` is the meeting id.

```bash
# Read the authoritative share state (host sees pending requests + canShare)
curl -s http://localhost:3000/session/<MID>/share \
  -H "Authorization: Bearer <HOST_TOKEN>"

# Host starts a share (screen) — returns an AUGMENTED mediaToken (screen-share publish)
curl -s -X POST http://localhost:3000/session/<MID>/share/start \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "contentType": "SCREEN" }'

# Default-deny: an unauthorized participant start is blocked + recorded
curl -s -X POST http://localhost:3000/session/<MID>/share/start \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<PARTICIPANT_TOKEN>", "contentType": "TAB" }'
# → 403 SHARE_NOT_PERMITTED  (screen_share.start_denied recorded)

# Host grants the participant standing permission
curl -s -X POST http://localhost:3000/session/<MID>/share/permission/grant \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "participantId": "<PID>" }'

# Request-to-share (participant) → host decision (V1)
curl -s -X POST http://localhost:3000/session/<MID>/share/request \
  -H 'content-type: application/json' -d '{ "sessionToken": "<PARTICIPANT_TOKEN>" }'
curl -s -X POST http://localhost:3000/session/<MID>/share/request/<REQ_ID>/decision \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "decision": "GRANT" }'

# Host spotlights a presenter (V1) — non-host attempt → 403 SHARE_SPOTLIGHT_DENIED
curl -s -X POST http://localhost:3000/session/<MID>/share/spotlight \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "spotlightParticipantId": "<PID>" }'

# Host stops any share (host override wins); presenter stops own (204)
curl -s -X POST http://localhost:3000/session/<MID>/share/stop \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "shareEventId": "<SHARE_ID>" }'
```

Observe the `/session` push events (`session:share_state`,
`session:share_started`, `session:share_stopped`, `session:share_request`) by
connecting a socket.io client to `/session` with a token (when
`SESSION_REALTIME_ENABLED=true`) — see
[contracts/screen-share-realtime.md](./contracts/screen-share-realtime.md).

## 6. Exercise the UI (mocked media)

`pnpm --filter @repo/web dev`, join a room as host. The room (`pages/session/room.tsx`)
shows a **Share** control (enabled per the server `canShare`), a source picker
(via mocked `getDisplayMedia`), a **presenter spotlight** control (host), a
**request-to-share** affordance (unauthorized participant) with host grant/deny
prompts, and a **pin** control (per-viewer, client-only). With no live SFU the
share track is mocked; the control state is real (TanStack Query + the session
socket invalidation).

---

## 7. Test matrix (Vitest) — acceptance criteria coverage

API black-box specs under `apps/api/test/` (booted Nest app via
`test/helpers.ts`; SFU mocked at `MediaServerPort`; realtime overridden with the
recording `SessionRealtimePort`; template-policy bound to a stub). Critical paths
carry **negative** tests (Article XV).

| Spec | Proves | SC / FR |
|---|---|---|
| `us1-screen-share-lifecycle.spec.ts` | Authorized start (screen/window/tab) returns an augmented credential + records `screen_share.started` with content type; stop ends it + records `screen_share.stopped`; source-unavailable/closed ends cleanly. | SC-001, FR-001/FR-003/FR-004 |
| `us2-share-permission-control.spec.ts` | Default-deny: unauthorized start blocked + recorded; host grant → can share; revoke → cannot (+ stops in-progress); host stop-any wins; policy change governs subsequent starts. | SC-002/SC-003, FR-005/FR-007/FR-008 |
| `screen-share-publish-authz.spec.ts` | **Control-plane publish authorization**: the base 004 credential carries NO screen-share publish; only an authorized share-start mints it; an unauthorized identity gets no grant (client-bypass refused). | SC-002, FR-006 |
| `us3-request-to-share.spec.ts` | Request notifies host + appears pending; host grant → can share (recorded); deny → cannot (recorded); requester cancel withdraws; one decision does not affect others; already-permitted → 409. | SC-004, FR-010/FR-011/FR-012/FR-013 |
| `us4-presenter-spotlight.spec.ts` | Host spotlight/un-spotlight recorded (before/after, correlation id); non-host attempt → 403 + recorded; auto-spotlight-on-share policy; spotlight clears when the spotlighted share ends. | SC-006, FR-017/FR-018/FR-019/FR-020 |
| `us6-one-active-share.spec.ts` | **One-active-share invariant**: host start takes over a participant's share (prior ends, recorded); a non-host start under refuse → 409; concurrent starts resolve to a single winner; never two simultaneous shares. | SC-005, FR-014/FR-015/FR-016 |
| `us7-share-audit-coverage.spec.ts` | Every trust-relevant action (start w/ type, stop, request, grant, deny, revoke, takeover, spotlight, denials) emits a record with actor/target/action/type/before-after/timestamp/correlation; per-viewer pin emits NO audit; records are append-only. | SC-008, FR-027/FR-029/FR-030 |
| `screen-share-tenant-isolation.spec.ts` | No share state / active share / request / spotlight / record of one org is visible or actionable by another across every surface; a HOST cannot act on another host's meeting. | SC-010, FR-028 |
| `screen-share-template-seam.spec.ts` | The room's initial permission mode matches the template-policy stub (host-only default when none); a host's explicit change overrides + is recorded. | SC-012, FR-009 |

Resilience (`us1`/sweeper): a presenter who disconnects does not leave a phantom
share — the sweeper ends it (recorded) and the room returns to its prior view
(SC-011, FR-026).

Web/admin specs (`pages/session/screen-share.test.tsx`, RTL + MSW + mocked
`lib/livekit`): the share affordance respects `canShare`; the source picker offers
screen/window/tab; request-to-share + host grant/deny prompts render and call the
generated client; per-viewer **pin** keeps content in focus for that viewer only
and clears when the share ends (SC-007); spotlight/pin focus changes are announced
(WCAG 2.2 AA) and all share strings are i18n keys (en+hi) (SC-013, FR-032/FR-033).
No annotation affordance is present (SC-014).

---

## 8. What you should NOT see (boundaries)

- No shared-content bytes captured or stored anywhere (FR-031) — only the content
  **type** (screen/window/tab) in records.
- No annotation/overlay UI (V2, FR-034/SC-014).
- No per-viewer pin in the DB or any endpoint (client-only, FR-030).
- No recording behavior — `recordingActive` stays `false` (read via the
  `ShareRecordingPort` no-op default; 008/012 own recording + consent).
- No second socket namespace — share rides the existing `/session` gateway.
