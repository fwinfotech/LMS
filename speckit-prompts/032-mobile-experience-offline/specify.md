As a learner on the move, I want a polished mobile app that lets me keep learning even with no or unreliable connectivity — download lessons and videos ahead of time, watch and complete them offline, and have my progress sync back accurately when I reconnect — so that patchy networks never cost me my place or my completed work.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want to use the core mobile app while connected — home, my courses, the course player, assessments, certificates, and notifications — so that I can learn from my phone with the same calm, accessible experience as the web.
    Acceptance (Given/When/Then):
    - Given I sign in on my phone, When I open the app, Then I see a home surface with my in-progress courses, upcoming deadlines, recent announcements, and a way to continue where I left off.
    - Given I open a course, When I play a lesson, Then the content plays and, on finishing it, my completion is recorded just as it is elsewhere on the platform.
    - Given a sensitive or push-driven event happens (a deadline nears, a grade is finalized, a certificate is issued), When I have allowed alerts, Then I receive a timely, localized alert on my device that opens the relevant screen.
    - Given I navigate the app, When I use larger text, a screen reader, or reduced motion, Then every screen remains usable and meets accessibility expectations in both light and dark appearance.
- P2: As a learner anticipating poor connectivity, I want to download selected lessons and their media for offline use, so that I can keep studying without a connection.
    Acceptance (Given/When/Then):
    - Given a downloadable lesson, When I choose to download it, Then its content and media are saved on my device and the download shows clear progress and a "available offline" state when complete.
    - Given I have no connection, When I open a downloaded lesson, Then it plays fully from the device without needing the network.
    - Given my device is low on space or a download fails, When I attempt or retry a download, Then I am told clearly what happened and can retry or free space, with no partial item presented as complete.
    - Given I no longer need a download, When I remove it, Then its stored content is deleted and the space is reclaimed.
- P3: As a learner who studied offline, I want my offline activity to sync back exactly once when I reconnect, so that I never lose work and never see duplicated or conflicting records.
    Acceptance (Given/When/Then):
    - Given I completed lessons while offline, When my device regains connectivity, Then those completions are sent and merged into my record without creating duplicates and without losing earlier completions.
    - Given the same offline activity is sent more than once (e.g. after an interrupted sync), When it is received again, Then it has no additional effect on my record.
    - Given my offline record and the server record differ for the same item, When they are reconciled, Then a single, well-defined outcome is chosen and I am informed if anything I did could not be applied. [NEEDS CLARIFICATION: offline conflict-resolution policy — last-writer, first-completion-wins, or server-authoritative — and what, if anything, the learner is shown.]
    - Given I am offline, When I view my course progress, Then I see my progress including offline activity, clearly marked as not-yet-synced until it reconciles.

Functional requirements:
- FR-001: The system MUST provide a mobile experience covering, at minimum, a learner home surface, the list of the learner's courses, the course player, assessment taking, certificates, and device alerts, faithful to the established product design.
- FR-002: The system MUST let a learner sign in on a mobile device and keep them signed in across app restarts until they sign out or their session ends, surfacing a clear re-authentication path when a session is no longer valid.
- FR-003: The system MUST let a learner mark selected lessons for offline use and download their content and associated media to the device for later viewing without a connection. [NEEDS CLARIFICATION: which content is downloadable — all published lessons, video and document blocks only, or per-instructor opt-in; and any per-item or total size limits.]
- FR-004: The system MUST show clear, accurate download state for each item — not started, downloading with progress, available offline, failed — and MUST never present a partially downloaded item as available offline.
- FR-005: The system MUST let a learner open and fully consume a downloaded lesson while the device has no connectivity, including playing downloaded media.
- FR-006: The system MUST let a learner remove a download and reclaim the device storage it used, and MUST inform the learner when device storage is insufficient to start or finish a download.
- FR-007: The system MUST capture a learner's lesson completions made while offline and retain them on the device until they are confirmed synced.
- FR-008: The system MUST, on regaining connectivity, send captured offline activity and have it merged into the learner's authoritative record idempotently, so that resending the same captured activity has no additional effect and earlier completions are never lost.
- FR-009: The system MUST reconcile differences between offline-captured activity and the server record using a single defined policy, and MUST inform the learner of any captured activity that could not be applied. [NEEDS CLARIFICATION: confirm the conflict-resolution policy and the learner-facing messaging.]
- FR-010: The system MUST show the learner their progress and completion state while offline, including not-yet-synced activity, and MUST clearly distinguish synced from pending state until reconciliation completes.
- FR-011: The system MUST deliver timely device alerts for the events that matter to a learner (such as nearing deadlines, finalized grades, issued certificates, and announcements), honoring the learner's per-event alert preferences, and MUST open the relevant screen when an alert is acted on. [NEEDS CLARIFICATION: device-alert delivery provider for the supported device platforms.]
- FR-012: The system MUST let a learner grant or revoke permission for device alerts and adjust which alert types they receive, and MUST suppress alerts when permission is absent.
- FR-013: The system MUST present every mobile screen in the learner's chosen language, show dates and deadlines in the learner's timezone, and format numbers and currency for the learner's locale.
- FR-014: The system MUST meet accessibility expectations on mobile — usable with larger text and a screen reader, sufficient contrast, light and dark appearance, and respect for a reduced-motion preference.
- FR-015: The system MUST scope all content, progress, alerts, and downloads a learner sees on mobile to the learner's own records within their organization, and MUST NOT expose another learner's or another organization's data.
- FR-016: The system MUST refuse to record or sync any completion for content the learner is not enrolled in or no longer has access to, even when that content was previously downloaded.
- FR-017: The system MUST behave safely on an out-of-date app version, informing the learner when the app is too old to continue and guiding them to update rather than failing silently.
- FR-018: The system MUST protect downloaded content and captured offline activity stored on the device so that it is not readable by other apps or users of the device, and MUST clear it on sign-out.

Key entities (plain-language business concepts, with key attributes/relationships):
- Mobile session: a learner's signed-in state on a specific device, persisted across restarts, tied to one learner and one organization, endable by sign-out or expiry.
- Downloadable item: a lesson (and its media) a learner has marked for offline use, with a download state (not started, downloading, available offline, failed), size on device, and the moment it became available.
- Offline activity record: a lesson completion (or similar progress event) captured on the device while offline, awaiting sync, with the moment it occurred and a pending/synced/failed state.
- Sync outcome: the result of reconciling offline activity with the authoritative record — applied, already-applied (no effect), or rejected with a reason the learner can be shown.
- Device alert preference: the learner's permission and per-type choices for device alerts.
- Device alert: a timely message delivered to the learner's device for a relevant event, carrying enough context to open the right screen.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A signed-in learner reaches the continue-learning action on the mobile home surface in 3 taps or fewer.
- SC-002: A downloaded lesson opens and begins playing with no connectivity within 2 seconds in at least 95% of attempts.
- SC-003: Re-syncing an offline batch of up to 50 captured completions, including ones already on record, results in exactly 0 duplicate completions and 0 lost prior completions.
- SC-004: 100% of offline-captured completions made while disconnected are reflected in the learner's authoritative record within 30 seconds of regaining connectivity, or the learner is told which ones could not be applied and why.
- SC-005: A partially downloaded or failed item is shown as available offline in 0% of cases.
- SC-006: Acting on a device alert opens the correct in-app screen in at least 99% of cases.
- SC-007: 0 instances of a learner seeing another learner's content/progress or any data from another organization on mobile.
- SC-008: 100% of mobile screens pass an automated accessibility check at the target standard, in both light and dark appearance.
- SC-009: Removing a download reclaims at least 99% of the device storage it occupied within 5 seconds.
- SC-010: When the app version is below the minimum supported, 100% of learners are shown an update prompt instead of a broken or silently failing screen.

Assumptions:
- Assumes feature 005 (frontend foundation) is already delivered (provides the mobile app shell, navigation, the generated typed client access, theme toggle, and localization scaffolding the mobile experience builds on).
- Assumes feature 004 (design system) is already delivered (provides the native component library, design tokens, motion system, and accessibility primitives the mobile screens consume).
- Assumes feature 016 (progress tracking) is already delivered (provides the authoritative completion record and the idempotent offline-progress ingestion path that offline activity is replayed into).
- Assumes feature 013 (files & media) is already delivered (provides secure, fast media delivery and the only sanctioned way to obtain media for offline download).
- Assumes features 011/012 (courses, lessons & content), 015 (enrollment & access), 017/018 (assessments & submissions), 020 (certificates), and 021 (notifications) are already delivered and expose the data and alerts the mobile experience presents; this feature assembles existing capabilities and adds offline download, offline capture, and sync rather than introducing new server-side learning rules.
- Assumes the supported device platforms are the two mainstream mobile platforms; the device-alert provider for each is open. [NEEDS CLARIFICATION: confirm device-alert provider per platform.]
- Default offline reconciliation, pending clarification, treats the authoritative record as the source of truth and never silently discards a learner's completion; the exact conflict policy and learner messaging are open. [NEEDS CLARIFICATION: confirm conflict-resolution policy and downloadable-content scope and size limits.]

Implements UX-M, OFF; satisfies Articles XVI, XIX.
