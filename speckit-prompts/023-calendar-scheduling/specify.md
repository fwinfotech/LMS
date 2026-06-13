A unified calendar gives every learner and instructor one place to see their deadlines, scheduled lessons, and course events — each shown in their own timezone — with reminders ahead of time and a personal feed they can subscribe to from an outside calendar app, so nobody misses a due date or session.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want a single calendar that shows every assessment due date and course event from the courses I am enrolled in, displayed in my own timezone, so that I always know what is due and when.
    Acceptance (Given/When/Then):
    - Given I am enrolled in two courses with upcoming assessment due dates, When I open my calendar for the current month, Then I see an entry for each due date on the correct day, labelled with the course and assessment, with no entries from courses I am not enrolled in.
    - Given an assessment due date is stored as a specific moment in time, When I view it from a device set to a different timezone than the instructor's, Then the entry appears on the day and time that corresponds to my own timezone.
    - Given I switch from month view to a list of upcoming items, When the list renders, Then items are ordered earliest-first and each shows how far away it is.
- P2: As a learner or instructor, I want to receive a reminder before an item on my calendar, so that I have time to act.
    Acceptance (Given/When/Then):
    - Given an assessment is due in a course I am enrolled in and I have reminders enabled, When the reminder lead time before the due moment is reached, Then I receive exactly one reminder for that item through my chosen channel.
    - Given I have already received a reminder for an item, When reminder processing runs again, Then I do not receive a duplicate reminder for the same item and lead time.
    - Given an item's date later changes or the item is removed, When the new reminder time would be in the past or the item no longer exists, Then no reminder is sent for the stale date.
- P3: As a learner or instructor, I want a private link to subscribe to my calendar from my own calendar app, so that my LMS deadlines appear alongside the rest of my schedule.
    Acceptance (Given/When/Then):
    - Given I request my personal calendar feed, When I add its link to an external calendar app, Then my upcoming deadlines and events appear there and refresh as my schedule changes.
    - Given a personal feed link, When it is opened without my personal access token, Then no calendar data is returned.
    - Given I suspect my feed link has leaked, When I reset it, Then the previous link stops returning data and a new link begins working.

Functional requirements:
- FR-001: The system MUST present each person a calendar of the items relevant to them: assessment due dates and course/enrollment events drawn only from the courses they are enrolled in or teach.
- FR-002: The system MUST scope every calendar to a single organization, so a person never sees items belonging to another organization.
- FR-003: The system MUST store every calendar moment as an absolute point in time and display it in the viewing person's timezone, with the displayed day and time always matching that timezone.
- FR-004: The system MUST offer at least a month view and an upcoming-items list, both filterable by course, and MUST order the list earliest-first.
- FR-005: The system MUST let a person see the detail of any calendar item (its title, course, type, and exact local time) and navigate from it to the related course material where one exists.
- FR-006: The system MUST send a reminder ahead of an item's moment to people who have reminders enabled for it, using the lead time(s) in effect for that person or item.
- FR-007: The system MUST deliver at most one reminder per person, per item, per configured lead time, even when reminder processing runs more than once.
- FR-008: The system MUST recompute or cancel a pending reminder when the underlying item's date changes or the item is removed, and MUST NOT send a reminder for a moment that is already in the past.
- FR-009: The system MUST let each person enable or disable reminders and choose a delivery channel, honoring their existing notification preferences.
- FR-010: The system MUST provide each person a personal, subscribable calendar feed that reflects their upcoming items and stays current as their schedule changes.
- FR-011: The system MUST require the requesting person's own private access token for their feed and MUST return no calendar data to a request lacking it.
- FR-012: The system MUST let a person reset their feed access so the previous link immediately stops working and a new one begins working.
- FR-013: The system MUST keep heavy reminder and feed work off the path that serves a person opening their calendar, so the calendar view loads promptly regardless of reminder volume.
- FR-014: The system MUST present all calendar labels, item types, and relative-time phrasing in the viewing person's chosen language.
- FR-015: The system MUST reflect a newly created, changed, or removed deadline or course event in the calendar within a bounded freshness window, without the person taking any refresh action beyond reopening the view. [NEEDS CLARIFICATION: acceptable freshness window for an item to appear on the calendar after its source changes]
- [NEEDS CLARIFICATION: which item types beyond assessment due dates and enrollment/course events are in scope at launch — e.g. scheduled live sessions, instructor office hours, organization-wide announcements]
- [NEEDS CLARIFICATION: default reminder lead time(s) and whether a person may configure their own lead times per item or only globally]

Key entities (plain-language business concepts, with key attributes/relationships):
- Calendar item: one dated thing shown on a person's calendar — has a title, a type (deadline or event), an exact moment, an optional end, the source it came from, and the course it belongs to.
- Source reference: the originating record a calendar item mirrors (an assessment due date, or a course/enrollment event); when the source changes, the calendar item changes with it.
- Reminder: an intent to notify a specific person about a specific item a set lead time before its moment; tracks whether it has already fired so it is never sent twice.
- Reminder preference: a person's choice of whether reminders are on, the lead time(s), and the delivery channel.
- Personal feed: a per-person subscribable view of their upcoming items, reachable only with that person's private access token, which can be reset.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A learner enrolled in up to 10 courses can open their calendar and see all relevant deadlines for the current month in 1 action, with 100% of entries shown on the correct local day.
- SC-002: For a person and an instructor in timezones 12 hours apart viewing the same deadline, the displayed local day/time is correct for each of them in 100% of cases.
- SC-003: At least 95% of due reminders are delivered within 5 minutes of their scheduled moment, and zero duplicate reminders are sent for the same person, item, and lead time.
- SC-004: When a deadline date changes, no reminder for the old date is sent in 100% of cases, and the calendar reflects the new date within the agreed freshness window.
- SC-005: A person can obtain and subscribe to their personal feed in at most 3 steps, and a feed request without the person's private token returns calendar data in 0% of cases.
- SC-006: After a feed reset, the previous link returns data in 0% of attempts within 1 minute, while the new link returns the person's items.
- SC-007: The calendar month view loads in under 2 seconds for a person with up to 200 upcoming items, regardless of how many reminders are pending platform-wide.

Assumptions:
- Assumes feature 015 (enrollment & access) is already delivered (provides who is enrolled in which course and the course/enrollment events to surface, scoped to one organization).
- Assumes feature 017 (assessments & quizzes) is already delivered (provides assessment due dates with explicit timezone semantics, the primary deadline source).
- Assumes feature 021 (notifications) is already delivered (provides per-person delivery preferences and the channels through which reminders are sent — calendar is a reminder source, not its own delivery system).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides the reliable, off-request-path scheduling that fires reminders and refreshes feeds).
- Assumes feature 007 (i18n & localization) is already delivered (provides each person's language and timezone for correct display).
- This feature reads from existing deadline/event sources rather than letting people create free-form personal calendar entries, unless the clarification above expands scope.
- Reminders are an opt-in convenience layered on a person's existing notification preferences; the calendar never bypasses those preferences.

Implements CAL; satisfies Articles VII, XV.
