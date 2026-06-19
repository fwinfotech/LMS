# Quickstart: Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling`

> Demo the delivered slice: a learner's enrolled-course assessment due-dates appear on their calendar and
> in a subscribable ICS feed, tenant- and enrollment-scoped, timezone-correct.

## Prerequisites

- API running locally (see memory: "Run full stack locally" — ports/env, Redis optional).
- A tenant with at least one course (015), one published assessment with a `dueAt` (017), and a learner
  enrolled in that course (015).
- A valid JWT for the learner (`Authorization: Bearer …`).

## 1. See upcoming items

```bash
curl -s http://localhost:3000/v1/calendar \
  -H "Authorization: Bearer $LEARNER_JWT"
```

Expect a JSON array, earliest-first:

```json
[{ "id": "…", "type": "assessment_due", "title": "Quiz", "dueAt": "2026-12-01T10:00:00.000Z", "courseId": "…" }]
```

- A learner with no enrollments (or no published, dated assessments) gets `[]`.
- The `dueAt` is UTC (`Z`); render it in the viewer's timezone client-side.

## 2. Verify scoping

- Enroll the learner in a second course with its own dated assessment → both appear.
- Unenroll (or use a learner not in the course) → those items disappear.
- A learner in another tenant never sees these items (tenant filter).
- Soft-delete, unpublish, or clear the `dueAt` on an assessment → it drops off the calendar.

## 3. Subscribe to the ICS feed

```bash
curl -s http://localhost:3000/v1/calendar/ics \
  -H "Authorization: Bearer $LEARNER_JWT"
```

Returns `Content-Type: text/calendar; charset=utf-8`:

```
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Lumen LMS//Calendar//EN
BEGIN:VEVENT
UID:…@lumen
DTSTART:20261201T100000Z
SUMMARY:Quiz
END:VEVENT
END:VCALENDAR
```

- Without a valid session, the request is rejected (401) and returns no calendar data.

## 4. Run the test

```bash
# from repo root, with a local test Postgres (see memory: "Local Postgres DB tests")
pnpm --filter @repo/api test calendar.invariant
```

The integration test (`apps/api/src/modules/calendar/calendar.invariant.test.ts`) seeds a course +
published dated assessment, asserts an unenrolled learner sees 0 items, then enrolls and asserts the item
appears with the correct title and that the ICS feed contains a `VEVENT`. It skips when no test DB is set.

## Not in this slice

Reminders, reminder preferences, a token-gated/resettable feed, month-view filtering, non-assessment item
types, and the web calendar UI are specified but not yet built (see `spec.md` Assumptions and
`tasks.md` Deferred).
