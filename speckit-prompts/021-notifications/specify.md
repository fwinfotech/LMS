People are kept informed about the moments that matter in their learning — being enrolled, an approaching deadline, a grade becoming available, a certificate being issued, or an announcement — through timely notifications delivered by email, device alerts, and an in-app notification center, in the person's own language, with preferences they control, so that nobody misses an important event and nobody is flooded with messages they do not want.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want to be notified when something important happens to me (I am enrolled, a deadline is near, a grade is ready, a certificate is issued, or an announcement is posted), so that I can act on it without constantly checking the platform.
    Acceptance (Given/When/Then):
    - Given an important learning event occurs about me, When the system processes it, Then a notification is created and delivered to me through each channel I have enabled for that event type, written in my chosen language, within the platform's timeliness target.
    - Given I open the in-app notification center, When I view my notifications, Then I see each one with a clear title, summary, time, and a way to mark it read, and the unread count reflects what I have not yet seen.
    - Given the same underlying event is processed more than once, When notifications are generated, Then I receive that notification only once per channel (no duplicates).
- P2: As any user, I want to control which events notify me and through which channels, so that I receive what is useful to me and nothing more.
    Acceptance: Given my notification preferences, When I turn a channel off for an event type, Then I no longer receive that event type on that channel while still receiving it on channels I left on; Given I have opted out of an optional category entirely, Then I receive nothing in that category, while required service messages still reach me.
- P3: As a platform operator, I want delivery to be tracked and undeliverable addresses to be suppressed, so that repeated failures and complaints do not harm the platform's ability to reach everyone else.
    Acceptance: Given a notification is sent, When delivery is attempted, Then its outcome (queued, sent, delivered, failed, suppressed) is recorded; Given an address hard-fails or a recipient reports a message as unwanted, Then that address is added to a suppression list and no further messages of that kind are sent to it until it is cleared; Given a transient delivery failure, Then delivery is retried a bounded number of times before being marked failed.

Functional requirements:
- FR-001: The system MUST generate notifications in response to important learning events — at minimum: a learner being enrolled, an approaching assessment deadline, a grade becoming available, a certificate being issued, and an announcement being posted — and MUST be the single owner of turning these events into notifications so the same event is not notified by more than one part of the platform.
- FR-002: The system MUST support delivery through multiple channels — email, device alert (push), and an in-app notification center — and MUST treat each channel independently so that one channel failing does not prevent delivery on the others.
- FR-003: The system MUST present each person an in-app notification center listing their notifications with a title, summary, originating event, timestamp, and read/unread state, and MUST maintain an accurate unread count.
- FR-004: The system MUST let each person mark a notification (or all notifications) read, and MUST reflect that immediately in the unread count.
- FR-005: The system MUST let each person set per-event-type, per-channel notification preferences, and MUST honor those preferences when deciding what to deliver and where.
- FR-006: The system MUST distinguish required service notifications (which always reach the person) from optional categories (which a person may fully opt out of), and MUST never deliver an optional notification a person has opted out of.
- FR-007: The system MUST render every notification in the recipient's chosen language using a localized template for that notification type, and MUST present any dates and times in the recipient's own timezone.
- FR-008: The system MUST record a delivery status for every notification on every channel — at minimum: queued, sent, delivered, failed, and suppressed — together with the time of the latest status change.
- FR-009: The system MUST retry a transient delivery failure a bounded number of times with increasing delay before recording it as failed, and MUST not lose a notification because of a temporary delivery problem.
- FR-010: The system MUST maintain a suppression list of addresses that have hard-failed or that a recipient has reported as unwanted, and MUST NOT send further messages of the affected kind to a suppressed address until it is cleared.
- FR-011: The system MUST ingest deliverability feedback about bounced or complained-about messages from the delivery providers and MUST update delivery status and the suppression list accordingly. [NEEDS CLARIFICATION: which channels and providers supply automated deliverability feedback at launch versus manual suppression only.]
- FR-012: The system MUST ensure each notification belongs to exactly one organization and one recipient, and MUST never let a person see another person's notifications or another organization's notifications.
- FR-013: The system MUST produce notifications reliably off the main interaction path, so that creating notifications never slows the action that triggered the event.
- FR-014: The system MUST ensure that processing the same triggering event more than once results in at most one notification per recipient per channel for that event.
- FR-015: The system MUST consent-gate any notification flow that relies on a person's personal contact details, refusing to deliver through a channel for which the required consent is absent while still recording the notification in-app where lawful.
- FR-016: The system MUST let an authorized organization admin or instructor compose and send an announcement to a defined audience, which then becomes a notification for each targeted recipient subject to their preferences. [NEEDS CLARIFICATION: announcement audience targeting at launch — whole organization, a course's enrolled learners, or a specific role.]

Key entities (plain-language business concepts, with key attributes/relationships):
- Notification: a single message intended for one recipient within one organization, with a type, the event that triggered it, a localized title and body, a created time, and a read/unread state.
- Delivery Attempt: the record of trying to deliver one notification on one channel, with its channel, status (queued, sent, delivered, failed, suppressed), attempt count, and latest status time.
- Channel: a way of reaching a person — email, device alert, or in-app — each of which can be independently enabled or disabled by the person.
- Notification Preference: a person's choice, per event type and per channel, of whether to receive that kind of notification there, distinguishing required service messages from optional categories.
- Notification Template: the localized title and body pattern for a given notification type and language, used to render the message for a recipient.
- Suppression Entry: an address that must not be contacted on a given channel because it hard-failed or the recipient reported its messages as unwanted, with the reason and time recorded.
- Announcement: an authored message sent by an admin or instructor to a defined audience, which becomes a notification for each targeted recipient.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 95% of notifications for a triggering event are delivered to every enabled channel within 60 seconds of the event occurring.
- SC-002: Processing the same triggering event at least 3 times produces exactly 1 notification per recipient per channel.
- SC-003: 100% of delivered notifications are rendered in the recipient's chosen language and show dates/times in the recipient's timezone (0 messages in a non-chosen language).
- SC-004: 100% of channel-and-event-type preferences a person sets are honored on the very next matching event (0 messages on a disabled channel; 0 optional messages after opt-out).
- SC-005: 100% of addresses on the suppression list receive 0 further messages of the suppressed kind until cleared.
- SC-006: A transient delivery failure is retried at least 3 times before being recorded as failed, and 0 notifications are lost to a single transient failure.
- SC-007: 0 cross-recipient and 0 cross-organization notification accesses succeed across the full test suite.
- SC-008: The in-app unread count matches the actual number of unread notifications 100% of the time across the test suite, and a person can clear all unread notifications in no more than 1 action.
- SC-009: Generating notifications adds no more than 50 milliseconds to the action that triggered the originating event (work happens off the main interaction path).

Assumptions:
- Assumes feature 003 (jobs & events foundation) is already delivered (provides the event stream of important state changes plus reliable background processing, retries, dead-letter handling, and the outbox this feature subscribes to as the sole event-to-notification owner).
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization scoping every notification is isolated to).
- Assumes feature 007 (internationalization & localization) is already delivered (provides each person's chosen language and timezone and the shared message-catalog mechanism used to localize templates).
- Assumes features 011/015/016/019/020 contribute the triggering events (course published, learner enrolled, grade available, certificate issued) and that assessment deadlines (017) feed approaching-deadline reminders; where an upstream event source is not yet present, that notification type is simply inactive until its source ships.
- Assumes feature 009 (consent & compliance) is available for consent-gating contact-detail channels; where 009 is not yet present, contact-channel flows default to the platform's consent behavior.
- Assumes feature 028 (integrations) supplies automated bounce/complaint deliverability feedback for some channels; where it is not yet present, suppression is maintained from hard delivery failures and manual entries, with the open provider question flagged above as [NEEDS CLARIFICATION].
- Default delivery retry budget tolerates transient failures with increasing delay; default unset preferences enable required service notifications on all channels and optional notifications on a sensible subset; open audience-targeting and deliverability-feedback questions are flagged above as [NEEDS CLARIFICATION].

Implements NOTIF; satisfies Articles VII, XIII, XV.
