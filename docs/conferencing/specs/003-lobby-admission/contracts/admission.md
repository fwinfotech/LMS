# Contract: Admission decisions (member — host & granted assistant)

Conventions & codes: [README.md](./README.md). Design: research R5/R7/R11; spec FR-006..FR-010,
FR-019, FR-019b, FR-020, FR-024, FR-025; US1, US4, US7.

Member control plane: Bearer **access token** + `@OrgScoped()` under
`/orgs/:orgId/meetings/:meetingId/lobby`. Permissions per [README.md](./README.md). HOST own-meeting
scope and the ASSISTANT live-grant requirement are enforced at the service layer.

---

### GET /orgs/:orgId/meetings/:meetingId/lobby/arrivals

The live, ordered waiting queue (FIFO — FR-019). Permission: `lobby:read`.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "items": ArrivalViewDto[], "room": RoomStateDto }` | `items` ordered by `arrivedAt` ASC (longest-waiting first, FR-019/SC-006); each row projected for the **caller's role** (R11). `room` carries lock/policy/host-presence so one call hydrates the console. |
| 403 | `PERMISSION_DENIED` | lacks `lobby:read`. |
| 403 | `PRESCREEN_NOT_GRANTED` | assistant without a live grant (default-deny) — recorded `lobby.action_denied` (FR-019b/US4-AS2). |
| 404 | `NOT_FOUND` | unknown/foreign meeting (tenant invisibility). |

**Field-level access control (FR-024, C2, SC-007).** `ArrivalViewDto` is role-projected by a single
mapper (R11):
- **host / owner / admin**: `{ id, claimedDisplayName, reasonForVisit, inviteStatus, arrivedAt, waitingMs, state, intakeSummary, flags, decision }`.
- **assistant**: the same **minus `intakeSummary`**, plus `intakeSummaryRedacted: true`. The assistant
  projection MUST NOT contain `intakeSummary` (asserted by test, SC-007).

`intakeSummary` is fetched read-only via `IntakeSummaryPort` (R10); `null` when unavailable — the row
still renders (FR-027/SC-012). `decision = { kind, actorType, decidedByAccountId, matchedRuleId, readmission } | null`.

> Default query returns `WAITING` rows; `?include=decided` adds recently-decided rows for the host's
> session timeline view (US7-AS2). The full immutable history is feature 009's read surface.

---

### POST /orgs/:orgId/meetings/:meetingId/lobby/arrivals/:arrivalId/admit

Admit a waiting arrival. Permission: `lobby:admit` (assistant also needs a live grant). Idempotent &
safe to retry (Article XII): admitting an already-`ADMITTED` arrival returns 200 with the current
state and no new audit event.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "arrival": ArrivalViewDto }` `state: "ADMITTED"` | guarded `WAITING→ADMITTED`; removed from the queue; handed off toward media (FR-007). |
| 409 | `ROOM_LOCKED` | room locked — a manual admit of a *new* arrival is still permitted for someone already waiting (FR-013); this code applies only when the engine forbids the admit (e.g. arrival was refused-locked, never queued). |
| 409 | `LOBBY_CAPACITY_REACHED` | admitting would exceed configured capacity (FR-034) — checked inside the admit transaction (R8). |
| 409 | `NOT_WAITING` / `INVALID_LOBBY_STATE` | arrival already `DENIED`/`LEFT` (re-deny/admit of a left arrival is invalid) (FR-028). |
| 403 | `PERMISSION_DENIED` / `PRESCREEN_NOT_GRANTED` | not permitted / ungranted assistant — recorded. |
| 404 | `NOT_FOUND` | unknown/foreign meeting or arrival. |

**Audit**: `lobby.admitted` (actor = host or assistant; `decisionKind` MANUAL_HOST/MANUAL_ASSISTANT;
before `WAITING`, after `ADMITTED`) (FR-029).

---

### POST /orgs/:orgId/meetings/:meetingId/lobby/arrivals/:arrivalId/deny

Deny a waiting arrival. Permission: `lobby:admit` (+ grant for assistant).

**Request** `{ "reason": "Wrong appointment time" }` (optional, shown in audit, not to the arrival).

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "arrival": ArrivalViewDto }` `state: "DENIED"` | guarded `WAITING→DENIED`; the arrival sees a clear "not admitted" outcome and is not connected (FR-008). |
| 409 | `NOT_WAITING` / `INVALID_LOBBY_STATE` | not in `WAITING`. |
| 403 | `PERMISSION_DENIED` / `PRESCREEN_NOT_GRANTED` | recorded. |
| 404 | `NOT_FOUND` | unknown/foreign. |

A host MAY later admit a previously-denied arrival (denial is reversible — FR-010): the arrival
re-presents (a fresh `WAITING` row via `POST /lobby/arrivals` — never auto-admitted on the old link,
FR-009), then the host admits that fresh row. A `DENIED` row is terminal/historical (the partial
unique index keeps it out of the live set, data-model.md), so a direct admit/deny targeting a `DENIED`
row returns `NOT_WAITING` (Article XII) — reversal flows through re-presentation, not by mutating the
terminal row, which keeps the deny→re-admit history faithful for reconstruction (FR-030). **Audit**:
`lobby.denied` on the deny; `lobby.admitted` on the later admit of the fresh row.

---

### POST /orgs/:orgId/meetings/:meetingId/lobby/arrivals/:arrivalId/flag

Assistant/host annotates an arrival for the host's attention (US4-AS5). Permission: `lobby:read`
(+ grant for assistant to write a flag).

**Request** `{ "note": "Client says they have the wrong time" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "flag": ArrivalFlagDto }` | flag attached; surfaced in the host's `ArrivalViewDto.flags` (FR-019b). |
| 403 | `PERMISSION_DENIED` / `PRESCREEN_NOT_GRANTED` | recorded. |
| 404 | `NOT_FOUND` | unknown/foreign meeting or arrival. |

**Audit**: `lobby.prescreen_action` (action subtype `flag`).

---

### POST /orgs/:orgId/meetings/:meetingId/lobby/arrivals/:arrivalId/override

Host override of an assistant's pending or prior decision (FR-025, US4-AS4, SC-008). Permission:
`lobby:admit` **and** the caller must be a host/owner/admin (an assistant cannot override). Body
chooses the winning outcome.

**Request** `{ "outcome": "ADMIT" }` or `{ "outcome": "DENY", "reason": "…" }`

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "arrival": ArrivalViewDto }` | the host's outcome supersedes any assistant decision on the same arrival; deterministic — host always wins (SC-008). |
| 409 | `INVALID_LOBBY_STATE` | arrival in a state where override is meaningless (already `LEFT`). |
| 403 | `PERMISSION_DENIED` | caller is an assistant (override is host-only). |
| 404 | `NOT_FOUND` | unknown/foreign. |

**Audit**: `lobby.host_override` (records the superseded assistant decision in `oldValue` and the
host's outcome in `newValue`) — both the assistant's original action and the override appear in the
trail (FR-025/US4-AS6).

---

### Concurrency invariants (SC-006, SC-008)

- All state changes are guarded `updateMany(where: { id, state })` (R7): two actors racing on the
  same arrival never produce a contradictory `ADMITTED`-and-`DENIED` state; the loser gets
  `NOT_WAITING`/`INVALID_LOBBY_STATE` or, for a host, the override path wins (SC-008).
- The queue stays FIFO-consistent across concurrent arrivals/decisions (SC-006); ordering key is the
  immutable `arrivedAt`.
