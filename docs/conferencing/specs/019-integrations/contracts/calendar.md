# Contract — Calendar sync: connect / disconnect / reconcile (FR-018…FR-021; US3)

The real adapter behind the 002 `CalendarSyncPort` (mock/no-live, R3). Owner/Admin connect/disconnect; reconciliation is server-driven (event-bus fan-out, not a client call). The port interface is UNCHANGED (build-order obligation).

Base path: `/orgs/{orgId}/integrations/calendar`

## `POST /orgs/{orgId}/integrations/calendar/connect` — connect (`integration:manage`)

**Request** (`ConnectCalendarDto`):

| Field | Type | Rules |
| --- | --- | --- |
| `provider` | `'GOOGLE' \| 'MICROSOFT'` | required |
| `accountLabel` | string | optional; non-secret display hint. **No live OAuth token is exchanged tonight (mock/no-live)** — a live adapter stores an encrypted token here later behind the unchanged port |

**Response 201** (`CalendarConnectionDto`): `{ id, provider, status: 'CONNECTED', accountLabel, createdAt }`. **Errors:** a second CONNECTED connection for the same (org, provider) → **409 CALENDAR_ALREADY_CONNECTED** (the partial-unique-index invariant); non-Owner/Admin → **403**; no MFA → **403 MFA_ENROLLMENT_REQUIRED**. Audited `integration.calendar_connected`.

## `GET /orgs/{orgId}/integrations/calendar` — list connections (`integration:read`)

**Response 200** (`CalendarConnectionListDto`): the org's connections (`id, provider, status, accountLabel, createdAt`). Org-scoped.

## `POST /orgs/{orgId}/integrations/calendar/{id}/disconnect` — disconnect (`integration:manage`)

Sets `status=DISCONNECTED`, `disconnectedAt=now`; stops future reconciliation. **Response 200** (`CalendarConnectionDto`). Disconnect with no CONNECTED connection → **409 CALENDAR_NOT_CONNECTED**. Audited `integration.calendar_disconnected`.

## Reconciliation (server-driven; the 002 seam filled, R3/R8)

NOT a client endpoint — driven by the `IntegrationEventBus` when a meeting lifecycle event fires (the same fan-out that feeds webhooks), invoking the bound `CALENDAR_SYNC_PORT` (the `MockCalendarSyncAdapter`):

| Meeting lifecycle | Port call | Mapping effect |
| --- | --- | --- |
| created | `pushMeeting(org, meetingId)` | upsert `CalendarSyncMapping` → state `SYNCED`, mock `externalEventId` minted |
| updated (time/details) | `pushMeeting(org, meetingId)` | upsert the mapping → `SYNCED`, `lastSyncedAt` bumped |
| cancelled | `removeMeeting(org, meetingId)` | mapping → `REMOVED` (no active external entry, mirrors 002 `.ics` cancel) |

- **Port interface unchanged:** the two-method `CalendarSyncPort` (`pushMeeting`/`removeMeeting`) covers create/update/cancel (update = upsert via `pushMeeting`, cancel = `removeMeeting`); no method is added. A test asserts the interface shape is unchanged AND that each lifecycle action produces the right mapping transition (SC-008).
- **Conflict rule (R8):** VideoMeet is authority for VideoMeet-owned meetings — a conflict overwrites the external entry to match the meeting (deterministic, never a merge). Audited `integration.calendar_reconciled` with a conflict marker.
- **Mock/no-live:** the adapter writes mapping rows instead of calling Google/Microsoft; no live OAuth/provider call.
- **Org-scoped + audited:** every reconcile is org-scoped and emits `integration.calendar_reconciled` in-tx.

## Inbound calendar callbacks

See [inbound.md](./inbound.md) — `@Public()`, signature + Zod validated before use, mapped to org via the stored connection, exactly-once; an inbound change to a VideoMeet-owned meeting is recorded but does not override VideoMeet authority (R8).

## Authorization matrix (negative tests)

| Actor | connect/disconnect | list/read |
| --- | --- | --- |
| Owner/Admin (MFA) | ✅ | ✅ |
| Auditor | ❌ 403 (recorded) | ✅ |
| Host/Assistant/Participant | ❌ 403 | ❌ 403 |
| Cross-org actor | ❌ 404 | ❌ 404 |
