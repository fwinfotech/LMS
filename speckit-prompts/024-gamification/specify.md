Learners stay motivated by seeing their effort recognized — daily learning streaks that build as they keep showing up, badges and achievements earned for milestones like finishing lessons, completing courses, and earning certificates, and optional standings that let them see how they compare within their organization — with every reward decided by clear, deterministic, fair rules so that two learners who did the same things always earn the same recognition.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want to earn badges and achievements automatically when I reach learning milestones, so that my progress is recognized without me having to claim anything.
    Acceptance (Given/When/Then):
    - Given an achievement rule whose conditions I have just met (for example, I finished my tenth lesson, completed a course, or earned a certificate), When the milestone is recorded, Then the matching badge is awarded to me, shown in my achievements collection with its name, description, icon, and the time it was earned.
    - Given I have already earned a particular badge, When the same milestone is processed again, Then I am not awarded that badge a second time and my collection is unchanged.
    - Given the same underlying milestone is recorded more than once, When achievements are evaluated, Then each eligible badge is awarded at most once (no duplicates).
- P2: As a learner, I want a learning streak that grows for each day I make progress and resets fairly when I miss a day, so that I am encouraged to keep a consistent habit.
    Acceptance: Given I made qualifying progress today, When my streak is updated, Then my current streak count increases by one for a new active day and my longest-ever streak is preserved; Given I made no qualifying progress within an allowed window expressed in my own timezone, When the window passes, Then my current streak resets to zero while my longest-ever streak is retained; Given I make progress more than once on the same day, Then my streak still counts that day only once.
- P3: As a learner, I want to see optional standings within my organization, so that I can see how my activity compares with my peers.
    Acceptance: Given standings are enabled for my organization, When I view them, Then I see a ranked list scoped to my organization with each participant's display name and score for the chosen period, my own position highlighted; Given standings are disabled for my organization, Then standings are not shown to anyone; Given a participant has opted out of appearing, Then they do not appear in anyone's standings while still earning their own badges and streak privately.

Functional requirements:
- FR-001: The system MUST recognize learning milestones — at minimum a lesson being completed, a course being completed, and a certificate being earned — and evaluate them against achievement rules to decide what recognition a learner has earned.
- FR-002: The system MUST award a badge or achievement to a learner automatically when that learner first satisfies the rule's conditions, without the learner needing to claim it.
- FR-003: The system MUST award each distinct badge to a given learner at most once, so that re-processing the same or repeated milestones never produces a duplicate award.
- FR-004: The system MUST record, for every award, the learner, the badge, the milestone that triggered it, and the moment it was earned, and MUST present a learner their own collection of earned badges with each badge's name, description, and icon.
- FR-005: The system MUST maintain, for each learner, a current learning streak and a longest-ever streak, where the current streak counts consecutive qualifying days and the longest-ever streak is never reduced.
- FR-006: The system MUST count at most one streak day per calendar day per learner, regardless of how many qualifying activities occur that day, with the day boundary determined in the learner's own timezone.
- FR-007: The system MUST reset a learner's current streak to zero when a full allowed window passes without qualifying progress, while retaining the learner's longest-ever streak. [NEEDS CLARIFICATION: the streak window — strictly one calendar day, or a grace period that tolerates a single missed day.]
- FR-008: The system MUST decide every award and streak outcome by deterministic rules, so that two learners with identical qualifying histories always receive identical recognition and the same inputs always produce the same result.
- FR-009: The system MUST evaluate and grant recognition off the main interaction path, so that recording a learner's progress is never slowed by gamification work.
- FR-010: The system MUST ensure each learner's badges, streaks, points, and standings belong to exactly one organization, and MUST never let a learner see or be ranked against another organization's data.
- FR-011: The system MUST support an optional standings view, scoped to a single organization and a chosen period, ranking participants by a defined score, and MUST be configurable per organization so an organization can enable or disable standings entirely. [NEEDS CLARIFICATION: which periods are offered (all-time, monthly, weekly) and the exact scoring basis (points, badges earned, streak length).]
- FR-012: The system MUST let a learner opt out of appearing in standings, and MUST exclude an opted-out learner from everyone's standings while still maintaining that learner's own private badges and streak.
- FR-013: The system MUST award and total points consistently when points are used, applying the same point value for the same kind of milestone every time. [NEEDS CLARIFICATION: whether points are in scope for the first release or deferred in favor of badges and streaks only.]
- FR-014: The system MUST define achievement rules and badge definitions as configurable data that authorized administrators can review, so that the recognition catalog is transparent and explainable rather than hidden in behavior. [NEEDS CLARIFICATION: whether organization admins can author or only view badge definitions at launch.]
- FR-015: The system MUST treat the recognition it computes as derived from underlying learning activity, so that if a milestone is later reversed (for example a certificate is revoked) the affected recognition can be reconciled rather than left inconsistent. [NEEDS CLARIFICATION: whether revoked milestones revoke their awards or awards are retained once earned.]
- FR-016: The system MUST present a learner's current streak and recently earned badges on their learning home so the recognition is visible where they study.

Key entities (plain-language business concepts, with key attributes/relationships):
- Badge Definition: a kind of achievement that can be earned, with a name, description, icon, the rule that grants it, and the organization it applies to.
- Achievement Rule: the deterministic condition that decides when a badge is granted (for example, complete N lessons, finish a course, earn a certificate), expressed so the same inputs always yield the same outcome.
- Earned Badge: the fact that a specific learner earned a specific badge, with the triggering milestone and the time earned; a learner earns any given badge at most once.
- Streak: a learner's habit record — current consecutive qualifying-day count, longest-ever count, last qualifying day, and the timezone used to determine day boundaries.
- Points Balance: a learner's accumulated score from milestones, when points are used, kept consistent with the milestone history.
- Standings Entry: a learner's rank and score within one organization for a chosen period, shown only when standings are enabled and the learner has not opted out.
- Milestone Event: an underlying learning achievement (lesson completed, course completed, certificate earned) that the recognition rules react to.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: When a learner meets a badge's conditions, the badge appears in their collection within 60 seconds of the milestone being recorded, in at least 99% of cases.
- SC-002: Re-processing the same milestone at least 3 times results in exactly 1 award of each eligible badge and 0 duplicate badges.
- SC-003: For 2 learners with identical qualifying histories, the awarded badges, points, and streak counts match 100% of the time (fully deterministic).
- SC-004: A learner who makes qualifying progress on 7 consecutive days, each evaluated in their own timezone, shows a current streak of exactly 7, and multiple activities on a single day still advance the streak by exactly 1.
- SC-005: A learner who misses the allowed window has their current streak reset to 0 while their longest-ever streak is preserved 100% of the time.
- SC-006: 0 cross-organization recognition accesses succeed across the full test suite, and no learner is ranked against a participant from another organization.
- SC-007: 100% of learners who opt out of standings appear in 0 other learners' standings, while still accruing their own badges and streak.
- SC-008: Computing recognition adds no more than 50 milliseconds to the action that recorded the underlying milestone (work happens off the main interaction path).
- SC-009: 100% of standings shown reflect only the configured organization and the selected period (0 entries from outside the organization or period).

Assumptions:
- Assumes feature 016 (progress tracking) is already delivered (provides lesson-completion and course-completion milestones that recognition reacts to).
- Assumes feature 020 (certificates) is already delivered (provides the certificate-earned milestone, and the revocation signal referenced by the reconciliation question above).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides the reliable stream of milestone events and the off-the-request-path background processing this feature consumes; recognition is computed as a downstream reaction, never by the feature that produced the milestone).
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the single organization every badge, streak, points balance, and standings entry is isolated to, and the per-organization setting that enables or disables standings).
- Assumes feature 007 (internationalization & localization) is already delivered (provides each learner's chosen language and timezone, used for badge text and for determining streak day boundaries).
- Assumes feature 021 (notifications) owns informing a learner that a badge was earned; this feature records the recognition and lets 021 announce it rather than messaging learners directly.
- Default recognition is additive and deterministic; points are treated as optional and may be deferred per the [NEEDS CLARIFICATION] above; standings default to disabled until an organization enables them; open questions on streak window, standings periods/scoring, badge authoring, and revoked-milestone reconciliation are flagged above as [NEEDS CLARIFICATION].

Implements GAM; satisfies Articles II, XIV.
