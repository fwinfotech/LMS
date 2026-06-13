A polished, calm, fast, and accessible web application that brings the learner and instructor experiences together in one place, faithful to the Lumen visual design: a role-aware home and navigation shell that lets a learner continue learning, see their courses, deadlines, announcements, and streak — and lets an instructor reach grading, course building, analytics, and conversations — with a global search, a notifications center, a course player, assessment-taking, certificates, a calendar, and messages, all available in light or dark and usable by people relying on assistive technology.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want a home that lets me continue where I left off and see my courses, upcoming deadlines, recent announcements, and my learning streak, and a way to move into a course and complete its lessons, so that I can keep making progress without hunting around.
    Acceptance (Given/When/Then):
      - Given I have signed in as a learner with at least one in-progress course, When I open my home, Then I see a "continue learning" entry for my most recent course, my enrolled courses, my upcoming deadlines, my latest announcements, and my current streak.
      - Given my home is showing, When I choose "continue learning", Then I am taken to the exact lesson I should resume, in 1 step.
      - Given I am inside a course, When I view its lessons and mark a lesson complete, Then my progress for that course updates and is reflected when I return to my home.
      - Given I have no enrolled courses yet, When I open my home, Then I see a clear, friendly empty state that points me to find a course rather than a blank screen.
- P2: As a learner, I want to take a timed assessment, see my grades and earned certificates, and view my deadlines and events on a calendar, so that I can be evaluated, prove my achievement, and stay on schedule.
    Acceptance (Given/When/Then):
      - Given an assessment is available to me, When I start it, Then I see the questions with a navigator and a timer, can move between questions, and can submit, after which I see confirmation that my submission was received.
      - Given a grade has been finalized for me, When I open my grades, Then I see my result for that assessment or course, and where a certificate was earned I can view and download it.
      - Given I have deadlines and scheduled events, When I open my calendar, Then I see them in my own timezone with the soonest items easy to find.
- P3: As an instructor, I want one navigation that takes me to grading, course building, analytics, and the conversations I need to handle, plus a shared global search and a notifications center, so that I can run my teaching from a single calm workspace.
    Acceptance (Given/When/Then):
      - Given I have signed in as an instructor, When I open the app, Then the navigation reflects my teaching role and gives me direct access to grading, course building, analytics, discussions, and messages.
      - Given I am anywhere in the app, When I use global search and the notifications center, Then I can find courses, lessons, people, or organizations and review my notifications without leaving my current task and lose no work.
      - Given I switch the theme between light and dark or have reduced-motion preferences, When I navigate the app, Then the appearance and motion respect my choice and my preference is remembered.

Functional requirements:
- FR-001: The system MUST present each signed-in person a home appropriate to their role, and MUST show a learner their continue-learning entry, enrolled courses, upcoming deadlines, recent announcements, and current streak, drawn from their own data only.
- FR-002: The system MUST provide a single navigation shell whose available destinations reflect the person's role (learner destinations such as home, my courses, calendar, grades, certificates, and messages; instructor destinations such as grading, course building, analytics, discussions, and messages), and MUST never offer a destination the person is not permitted to use.
- FR-003: The system MUST let a learner resume the appropriate next lesson of their most recent course in a single action from home.
- FR-004: The system MUST provide a course player that presents a course's lessons and content in order, lets a learner move through them, and lets a learner record completion of a lesson, after which their course progress updates.
- FR-005: The system MUST let a learner take an assessment with a visible question navigator and a countdown of remaining time, move freely between questions before submitting, and submit their attempt, after which they receive clear confirmation the attempt was received.
- FR-006: The system MUST keep a learner's assessment attempt safe so that an accidental repeat submission does not create a duplicate attempt and does not lose their answers.
- FR-007: The system MUST let a learner view their finalized grades and, where a certificate has been earned, view and download that certificate.
- FR-008: The system MUST present a learner a calendar of their deadlines, lessons, and events shown in their own timezone, with the nearest items readily findable.
- FR-009: The system MUST provide a global search that lets a person find the courses, lessons, people, or organizations they are permitted to see, accessible from anywhere in the app without losing the current task.
- FR-010: The system MUST provide a notifications center that shows a person their notifications, indicates how many are unread, and lets them mark notifications as read, with the unread indicator updating accordingly.
- FR-011: The system MUST let a learner read and send messages and read course announcements relevant to them within the experience.
- FR-012: The system MUST let an instructor reach their grading workload, course-building tools, teaching analytics, and the discussions and messages they are responsible for, showing only the courses and content they own.
- FR-013: The system MUST offer a light and a dark appearance, let a person switch between them, remember that choice for their next visit, and reduce or remove non-essential motion when the person prefers reduced motion.
- FR-014: The system MUST be operable and understandable by people using a keyboard only or a screen reader, including readable text at enlarged sizes, perceivable focus, meaningful labels, and sufficient contrast.
- FR-015: The system MUST present a clear loading state while content is being retrieved, a clear and recoverable error state when retrieval fails, and a clear, friendly empty state when a person has no items, for every primary surface. [NEEDS CLARIFICATION: the exact catalog of empty/loading/error states required per surface for the first release.]
- FR-016: The system MUST distinguish, in what it shows a person, the difference between not being permitted to see something, an action conflicting with the current state of the thing, and invalid input, and MUST guide the person toward the appropriate next step rather than showing a raw failure.
- FR-017: The system MUST present all text, dates, times, and numbers localized to the person's chosen language and region, with dates and times in their timezone, and MUST default to the platform's primary language and currency where a preference is absent. [NEEDS CLARIFICATION: which navigation destinations and surfaces are in scope for the first release versus deferred.]
- FR-018: The system MUST show only data belonging to the person's current organization and current role, and MUST not surface any other organization's or other person's data anywhere in the experience.

Key entities (plain-language business concepts, with key attributes/relationships):
- Person & Role Context: the signed-in person, their current organization, role (learner or instructor), and preferences (language, region, timezone, theme, reduced-motion); determines which navigation and surfaces are available.
- Home Summary: the personalized at-a-glance view for a person — continue-learning entry, enrolled courses, upcoming deadlines, recent announcements, and streak — assembled from their own data.
- Navigation Shell: the consistent frame around every screen — role-aware destinations, global search entry, notifications center, organization indicator, and theme control.
- Course Player View: the ordered presentation of a course's lessons and content a learner moves through and marks complete.
- Assessment-Taking View: the question navigator, timer, and submission flow a learner uses to attempt and submit an assessment.
- Grades & Certificates View: a learner's finalized results and earned, downloadable certificates.
- Calendar View: a learner's deadlines, lessons, and events shown in their timezone.
- Notifications Center: the list of a person's notifications with unread state and read actions.
- Messages & Announcements View: the conversations and course announcements a person reads and acts on within the experience.
- Surface State: the loading, empty, error, and ready conditions a surface can be in, so the experience always shows something purposeful.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A returning learner can resume their most recent lesson from home in 1 action.
- SC-002: A signed-in person reaches any of their permitted primary destinations (home, a course, grades, calendar, certificates, messages, notifications, or, for instructors, grading/building/analytics) in 2 navigation steps or fewer.
- SC-003: 95% of primary screens become usable (first meaningful content shown) within 2.5 seconds on a typical broadband connection.
- SC-004: 0 instances across the full test suite of a person being shown a destination, action, or data item they are not permitted to see, including any other organization's or person's data.
- SC-005: 100% of primary surfaces present a distinct loading, empty, and error state in their respective conditions across the test suite, with the error state offering a way to retry or recover.
- SC-006: The experience passes automated accessibility checks on 100% of primary screens with 0 critical violations, and every primary task is completable using only a keyboard.
- SC-007: A person can switch between light and dark appearance in 1 action, and that choice is still in effect on their next visit 100% of the time.
- SC-008: When a person prefers reduced motion, 100% of non-essential animation is suppressed across primary screens.
- SC-009: A learner can start an assessment, navigate between at least 2 questions, and submit it, with at most 1 duplicate-submission attempt producing 0 duplicate attempts and 0 lost answers.
- SC-010: A learner's home reflects newly recorded lesson completion within 5 seconds of returning to it.
- SC-011: The notifications center's unread count matches the actual number of unread notifications 100% of the time across the test suite, and a person can clear an unread notification in no more than 1 action.

Assumptions:
- Assumes feature 005 (frontend foundation) is already delivered (provides the web application shell, routing, server-state and data access plumbing, the design-system and theming providers, the language/region scaffolding, the sign-in-aware data access with refresh and route guards, and the typed-error handling the experience builds on).
- Assumes feature 004 (design system) is already delivered (provides the visual tokens, light/dark palette, typography, motion system honoring reduced-motion, and the shared web components the experience composes).
- Assumes features 011-012 (courses and lessons), 015-016 (enrollment and progress), 017-018 (assessments and submissions), 019 (grading), 020 (certificates), 014 (catalog and search), 021 (notifications), 022 (discussions and messaging), 023 (calendar), and 024 (gamification/streaks) are already delivered and expose the data and actions this experience presents; this feature assembles and polishes those surfaces and adds no new business rules of its own.
- Assumes feature 007 (internationalization & localization) is already delivered (provides language/region resolution, timezone rendering, and currency/number formatting the experience uses).
- This feature is responsible only for the learner and instructor web surfaces; the internal admin console is feature 031 and the mobile app is feature 032.
- Default assumption pending clarification: the first-release surfaces are home, course player, assessment-taking, grades, certificates, calendar, notifications, messages/announcements, and global search for both roles, each with a loading, empty, and error state; exact per-role navigation ordering, the precise MVP surface set, and the per-surface state catalog are confirmed during clarify.
- Open questions are flagged inline as [NEEDS CLARIFICATION] for the per-surface empty/loading/error catalog and for which navigation destinations are MVP versus deferred.

Implements UX-W; satisfies Articles XVI, XIX.
