Scheduled synchronous live classes are tied to a course and run through a pluggable
video-conferencing provider. An instructor schedules a live session on a course; enrolled learners get
a one-click join entry point; attendance is captured automatically; a recording is made available after
the session; the session shows up on each learner's calendar; and join reminders go out ahead of time.
This is a new module that closes real gaps in existing slices rather than a standalone island.

Capabilities to build:
- Schedule a live session on a course (title, start moment as an absolute time, expected duration),
  owned by an instructor of that course.
- Create a provider meeting when scheduling, behind a single replaceable port/adapter (e.g. Zoom / Google
  Meet / BigBlueButton) so the platform never couples to one conferencing service; obtain learner join
  coordinates and host coordinates.
- Join with access scoped to enrollment: only enrolled learners of the course (and the instructor as
  host) may reach the meeting; everyone else is refused. Join entry point is open only within a window
  around the scheduled time.
- Capture attendance automatically (join/leave times, attended duration) per participant, attributed to
  the right person — no manual roll-call. Instructor sees the roll; a learner sees only their own.
- Recording link made available after the session once the provider reports it ready, scoped to the same
  audience that could join.
- Surface the session on the calendar (extends 023, which today aggregates only assessment due dates and
  surfaces no class events) as a dated, timezone-rendered entry for enrolled learners + instructor.
- Send join reminders via the existing notification/reminder pathway (021 + 033), at-most-once per person
  per session per lead time.
- Reschedule and cancel: rescheduling updates the calendar entry + pending reminders (no fire for old
  time, no past-dated reminder); cancellation removes it from upcoming/joinable and stops reminders;
  both communicate the change to affected learners.

Dependencies / reuse:
- 011 courses (a session belongs to one course), 015 enrollment (who may join), 023 calendar (surface
  the session), 028 integrations (provider behind a port + authentic/fresh/de-duplicated inbound provider
  signals, exactly like the webhook pattern), 033 notifications-wiring (reminders + delivery), 007 i18n
  (tz/locale), 009 consent (recording participants). Confirmed: no live/meeting/webrtc/conferencing code
  exists in apps/api today — this is genuinely new.

Open questions (for the clarify pass):
- Which conferencing provider(s) at launch, and may multiple be configured per organization at once?
- How early does the join window open before start, and how long after the scheduled end does it stay
  joinable?
- Is recording on-by-default, opt-in per session, or governed by org policy — and how is participant
  recording consent handled?
- What are the default join-reminder lead time(s) for live sessions?

Suggested Implements line: LIVE (extends 011, 015, 023, 028, 033).
Suggested satisfies-Articles: IV, V, VI, VII, X, XIII, XV.
