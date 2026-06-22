# Contract: Reminder schedule (firing seam)

Conventions & codes: [README.md](./README.md). Design: research R9; spec FR-035..FR-038, US7, C9.
This feature owns the **reminder schedule** (which reminders exist + their due instants, computed
server-side) and **fires** an idempotent reminder-due signal at each due time. **Delivery** (email
now, SMS later) is **feature 016**, consumed here through a `NotificationPort` stub. There is no
public reminder API; the surfaces below are the read view and the internal firing seam.

---

## GET /orgs/:orgId/meetings/:meetingId/reminders

Read the reminder schedule for a meeting (all occurrences). Permission: `meeting:read` /
`meeting:read:any`. Query: `?occurrenceId=&state=&limit=&cursor=`.

**200** `{ "items": ReminderDto[], "nextCursor": string|null }`

```ts
ReminderDto = {
  id, occurrenceId, offsetMinutes, dueAt /*UTC*/,
  channel: 'EMAIL', recipientScope: 'ALL'|'HOST'|'PARTICIPANTS',
  state: 'PENDING'|'FIRED'|'CANCELLED'|'SKIPPED',
  firedAt: string|null, stale: boolean
}
```

Reminder offsets are set at create/edit (default `[1440, 10]` = 24h + 10m, R9; env-configurable;
template-overridable via 011 later). `dueAt = occurrence.startsAt − offsetMinutes` in UTC.

---

## Internal firing seam (no HTTP) — `ReminderSweeper` + `NotificationPort`

**`ReminderSweeper`** (`@nestjs/schedule`, every minute) — mirrors the feature-001
`InvitationExpirySweeper` idiom exactly:

1. Claim due rows: `SELECT … FROM "ReminderScheduleEntry" WHERE state = 'PENDING' AND dueAt <= now()
   FOR UPDATE SKIP LOCKED`.
2. For each, transition `PENDING → FIRED` via a guarded `updateMany(where state='PENDING')` — the
   guard makes firing **exactly-once** under retries/restarts/duplicate ticks (SC-009/FR-036).
3. Emit the signal through `NotificationPort.reminderDue(...)` carrying context for delivery
   (meeting id, occurrence id, dueAt, recipientScope, channel intent) — **no email is sent here**;
   the default `LoggingNotificationAdapter` records the intent.
4. Record `reminder.fired` (with `stale` when fired late after a missed tick — FR-038).
5. Log a per-run heartbeat (Article X — a missed tick is detectable from log absence; a missed tick
   is a P0 operational concern).

**Missed-tick policy (FR-038, C9)**: on recovery the same query naturally picks up due-but-unfired
rows. If the occurrence is still upcoming → fire late with `stale: true`. If the occurrence has
already passed → transition to `SKIPPED` (record `reminder.skipped`, reason `occurrence_passed`) —
never silently lost.

**Reschedule / cancel (FR-037)**: when an occurrence is rescheduled, its `PENDING` reminders are
recomputed (`dueAt` recomputed from the new start; rows past-now become `SKIPPED`). When an
occurrence/meeting is cancelled or skipped, its `PENDING` reminders are transitioned to `CANCELLED`.
A reminder whose `dueAt` is already past at configuration time is inserted directly as `SKIPPED`
(not fired retroactively — edge case).

**`NotificationPort`** (`meetings/notification.port.ts`):

```ts
interface NotificationPort {
  reminderDue(intent: {
    organizationId: string; meetingId: string; occurrenceId: string;
    dueAt: Date; offsetMinutes: number;
    recipientScope: 'ALL' | 'HOST' | 'PARTICIPANTS';
    channel: 'EMAIL'; stale: boolean; correlationId: string;
  }): Promise<void>;
}
```

Default binding: `LoggingNotificationAdapter` (logs/records the delivery *intent* only; no send, and
**it does not emit the audit event** — the `reminder.fired` audit is emitted once by the
`ReminderSweeper` at step 4, the component that owns the `PENDING → FIRED` state transition, so the
audit cannot double-fire regardless of which adapter is bound). Feature 016 replaces the adapter to
actually deliver — **no contract change** (Article XI). Recorded in [plan.md](../plan.md) "Deferred
dependencies".

---

### Invariants (SC-009, US7)

- Exactly one reminder-due signal per reminder per occurrence (`@@unique(occurrenceId, offsetMinutes,
  channel)` + guarded transition).
- A cancelled occurrence fires **none** of its reminders.
- Reminder timing is computed and fired **server-side**; clients never decide when a reminder fires
  (Article X).
