# Quickstart: Lobby, Waiting Room & Admission Control (003)

How to exercise feature 003 locally and the validation scenarios that prove it works end-to-end.
References the contracts in [contracts/](./contracts/) and the model in [data-model.md](./data-model.md)
instead of restating shapes. Implementation detail belongs in `tasks.md` / the implementation phase.

## Prerequisites

- Postgres 17 running (Docker container `videomeet-pg`):
  `postgresql://videomeet:videomeet@localhost:5434/videomeet`.
- `apps/api/.env` from `apps/api/.env.example` (the lobby adds optional vars below; defaults are safe).
- Repo deps installed: `pnpm install` (regenerates the Prisma client via `postinstall`).

### New environment variables (all optional — safe defaults)

Add to `apps/api/.env.example` and the Zod env loader (`apps/api/src/config/env.ts`):

| Var | Default | Meaning |
|---|---|---|
| `LOBBY_WAITING_IDLE_SEC` | `120` | A `WAITING` arrival whose `lastSeenAt` is older than this is swept to `LEFT` (R12). |
| `LOBBY_REALTIME_ENABLED` | `true` | When `false`, the socket gateway is not mounted (REST poll only) — useful for headless runs. |

(No new secret is required; the socket handshake reuses `JWT_SECRET` via `TokenService`.)

## One-time setup

```bash
# 1. Apply the additive migration (creates the 5 new tables + enums).
pnpm --filter @repo/database migrate:dev -- --name lobby_admission

# 2. Apply the non-declarative partial unique index (one live arrival per identity).
#    (Same mechanism used for identity_constraints.sql — see packages/database/prisma/migrations-extra/.)

# 3. Regenerate the typed API client after the new endpoints exist.
pnpm --filter @repo/api-client generate

# 4. Run the stack.
pnpm --filter @repo/api start:dev          # API on :3000, socket.io namespace /lobby
pnpm --filter @repo/web dev                # web SPA on :5173 (host console + waiting view)
pnpm --filter @repo/admin dev              # admin SPA (auto-admit policy editor)
```

OpenAPI/docs: `http://localhost:3000/docs`. Emit the spec for client gen:
`pnpm --filter @repo/api openapi:emit`.

## Walkthrough (happy path — US1 + US2)

The lobby sits **after** the feature-002 join flow. Use the 002 quickstart to create a meeting
(`admissionPolicy: "WAITING_ROOM"`, the default) and obtain a host link + participant link.

1. **Host joins** → `POST /join/host` (002) returns a `meeting_host` token. Mark presence:
   `POST /orgs/:orgId/meetings/:meetingId/lobby/room/host-present` (enables lock — C6).
2. **Participant arrives** → `POST /join/participant` (002, display name only) returns a
   `guest_session` token; then `POST /lobby/arrivals { sessionToken, reasonForVisit? }`
   ([arrivals.md](./contracts/arrivals.md)). Response: `state: "WAITING"`, `positionInQueue: 1`.
3. **Host sees the queue** → `GET /orgs/:orgId/meetings/:meetingId/lobby/arrivals` shows the arrival
   (FIFO, with claimed name + reason + invite status + wait time). In the web console, the arrival
   appears live via the `/lobby` socket and an ARIA live-region announces it.
4. **Host admits** → `POST …/lobby/arrivals/:arrivalId/admit`. The participant's `GET /lobby/arrivals/me`
   (or socket `arrival:state`) flips to `state: "ADMITTED"` with a `mediaHandoff` payload (the
   precondition feature 004 will consume — no SFU token minted here, C7).
5. **Host locks** → `POST …/lobby/room/lock`. A **new** participant link now gets `409 ROOM_LOCKED`
   from `POST /lobby/arrivals` — refused, not queued. `POST …/lobby/room/unlock` restores normal
   admission.

Every step above writes an `AuditEvent` (`lobby.arrival_waiting`, `lobby.admitted`,
`lobby.room_locked`, …) reconstructable as the session's access history (US7).

## Validation scenarios → success criteria

Run the API suite: `pnpm --filter @repo/api test`. Web/admin: `pnpm --filter @repo/web test`.

| Scenario | How to exercise | Proves |
|---|---|---|
| Held by default | Arrive at a WAITING_ROOM meeting; assert `state: WAITING`, not connected | SC-001, FR-001 |
| Admit/deny single | Admit one, deny another; assert states + audit | US1, FR-006..FR-008 |
| Deny → re-attempt | Deny, then re-`POST /lobby/arrivals` with the same link; assert `WAITING` again (never auto-admitted) | SC-003, FR-009 |
| Room lock refuses new | Lock; new arrival → `409 ROOM_LOCKED`; already-waiting still admittable | SC-004, FR-012/FR-013 |
| Lock before host present | Lock with `hostPresent:false` → `409 INVALID_LOBBY_STATE` + recorded | C6, US2-AS6 |
| Auto-admit precedence | Rules ADMIT(role=ASSISTANT) + a HOLD(role=ASSISTANT); assert HOLD wins; locked beats ADMIT | SC-005, FR-018/FR-015 |
| Default-deny unmatched | No matching rule → held | SC-005, FR-017 |
| FIFO ordering | Three concurrent arrivals; assert queue order by `arrivedAt` | SC-006, FR-019 |
| De-dup | Same identity opens link twice concurrently; assert one live row | FR-004 |
| Assistant field privacy | Granted assistant `GET …/arrivals`; assert no `intakeSummary`, `intakeSummaryRedacted:true` | SC-007, FR-024 |
| Ungranted assistant denied | Assistant without grant admits → `403 PRESCREEN_NOT_GRANTED` + recorded | SC-007, FR-019b |
| Host override wins | Assistant denies, host admits same arrival → host wins; both audited | SC-008, FR-025 |
| Grant revoked mid-flight | Revoke grant; assistant action → denied; pending un-acted decision void | FR-025a |
| Re-admission fast-path | Admit, set `droppedAt`, rejoin in-window unlocked → `ADMITTED readmission:true` (no re-queue); repeat locked → `ROOM_LOCKED` | SC-009, FR-023 |
| Re-admission after window | Rejoin after join window closed → `MEETING_ENDED` | FR-022/FR-023 |
| Invite status surfaced | Member vs guest arrival; assert `INVITED` vs `UNKNOWN`; indeterminate → `UNKNOWN` | US6, FR-018a |
| Audit coverage + append-only | Perform every action; assert each emits with actor/target/action/timestamp/correlation; no update/delete path | SC-010, FR-029/FR-030 |
| Tenant isolation | Org B host cannot read/act on org A's queue/rules/grants (404) | SC-011, FR-032 |
| Intake unavailable | `IntakeSummaryPort` returns null; host panel still renders name/reason/status/time | SC-012, FR-027 |
| Capacity seam | Bind a `RoomCapacityPort` returning 1; admit a 2nd → `409 LOBBY_CAPACITY_REACHED`; default null → proceeds | SC-013, FR-034 |
| 002 token accepted (seam live) | A `guest_session`/`meeting_host` token from the 002 join flow is accepted by `POST /lobby/arrivals` | plan.md "Capability this feature OWNS" |

## Real-time check (manual)

With `LOBBY_REALTIME_ENABLED=true`, open the web host console and a second browser as the participant.
Admitting in the console flips the participant's waiting view within a couple of seconds without a
reload (SC-002). Disable the socket (`LOBBY_REALTIME_ENABLED=false`) and confirm the REST poll
(`GET /lobby/arrivals/me`) still reflects decisions — in-app visibility never depends solely on the
socket (FR-021/R2).

## Gates before reporting done

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
pnpm --filter @repo/api-client generate   # contract + client in sync (Article XI/XIX)
```
All green is required (Article XVIII).
