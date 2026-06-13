# Contract: Reminder Lead-Time Configuration

The org's reminder lead-time set (the offsets, in minutes before start, at which reminders
fire). This is the **org layer** of the most-specific-wins precedence
(`per-meeting/template → org → vertical default`). It is a thin admin surface over the existing
`OrgMeetingDefaults.reminderOffsetsMinutes` column (R2/data-model §4) — the SAME column 002's
schedule already reads, so there is one source of truth and no drift. The **due-instant
computation and the schedule remain feature 002's** (this surface only sets the offsets).

Base path: `/orgs/{orgId}/notifications/lead-times`

---

## GET `/orgs/{orgId}/notifications/lead-times`

Read the org's effective reminder lead-time set + the vertical default it was seeded from.
`notification:read`.

**200 `ReminderLeadTimeDto`**
```jsonc
{
  "offsetsMinutes": [1440, 10],          // the org's configured set (empty = inherit the default)
  "source": "ORG",                        // "ORG" (saved) | "DEFAULT" (vertical/env default in effect)
  "verticalDefaultMinutes": [1440, 60, 10], // the recommended set for the org's vertical (presentation)
  "bounds": { "minOffsetMinutes": 1, "maxOffsetMinutes": 20160, "maxCount": 5 }
}
```

> `verticalDefaultMinutes` is a documented per-vertical recommendation (e.g. therapy favors a
> same-day nudge; education favors an earlier "prepare" + a near-start "join"). When
> `offsetsMinutes` is empty the env/002 default applies and `source` is `DEFAULT`.

---

## PUT `/orgs/{orgId}/notifications/lead-times`

Set the org's reminder lead-time set. `notification:manage` (mutating + privileged → MFA-gated).
Writes `OrgMeetingDefaults.reminderOffsetsMinutes` and audits `notification.lead_time_updated`
IN THE SAME TRANSACTION (old/new offsets). The change applies to **subsequently scheduled**
occurrences (002 computes due instants from this set); already-materialized reminders are
recomputed by 002 on the normal recompute path.

**Body `UpdateReminderLeadTimeDto`** (class-validator)
```jsonc
{
  "offsetsMinutes": [1440, 60, 10]   // each a positive int within bounds; deduped; max count enforced
}
```

**200 `ReminderLeadTimeDto`** — the saved set (`source: "ORG"`).
**422 `INVALID_LEAD_TIME`** — a non-positive / out-of-range / duplicate offset, or more than
`maxCount` offsets; nothing saved (`details` carries the bounds + the offending value).
**403 `PERMISSION_DENIED`** — non-Owner/Admin (recorded).
**403 `MFA_ENROLLMENT_REQUIRED`** — Owner/Admin without MFA.
**404 `NOTIFICATION_NOT_FOUND`** — foreign org (tenant isolation).

**Notes**:
- An empty `offsetsMinutes` array means "inherit the vertical/env default" (the existing column
  semantics: empty = use org/env reminder default).
- This endpoint owns ONLY the org offset layer. Per-meeting offsets are a meeting attribute
  (002); template-level offsets are template config (011) — neither is edited here.
