Admins and instructors see dashboards and reports — enrollment trends, completion rates, cohort
analysis, role distribution, and overall platform health — and can export them, so they can steer
learning outcomes and operate the platform; running these heavy reports never slows down or interferes
with the everyday actions learners and instructors take.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an organization admin, I want an overview dashboard of my organization's key learning
  metrics — total and active learners, enrollment trend over time, course-completion rate, and role
  distribution — so that I can understand engagement at a glance.
    Acceptance (Given/When/Then):
      - Given I am an admin of an organization with enrollments and completions, When I open the
        overview, Then I see current totals plus an enrollment trend across a date range I choose, and
        every number reflects only my own organization.
      - Given another organization has activity, When I view my overview, Then none of its data appears
        in any figure.
      - Given I narrow the date range, When the dashboard refreshes, Then the figures recompute for the
        selected window.
- P2: As an instructor, I want analytics for the courses I own — enrollments, completion and average
  progress, at-risk and inactive learners, and assessment performance — so that I can intervene where
  learners are struggling.
    Acceptance (Given/When/Then):
      - Given I own one or more courses, When I open course analytics, Then I see per-course
        enrollment, completion, and average-progress figures only for courses I own.
      - Given a learner has fallen behind a course's expected pace, When I view the at-risk list, Then
        that learner appears with the signal that flagged them.
      - Given a course I do not own, When I attempt to view its analytics, Then access is refused.
- P3: As an admin or instructor, I want to export any report I can view as a file and, for larger
  reports, request it and be told when it is ready, so that I can share it or analyze it elsewhere.
    Acceptance (Given/When/Then):
      - Given a report on screen, When I export it, Then I receive a file whose contents match the
        on-screen figures for the same filters.
      - Given a large export, When I request it, Then it is prepared in the background and I am notified
        when it can be downloaded, without my dashboard freezing.
- P3: As an organization admin, I want a platform-health view — background-job throughput and failures,
  cache effectiveness, search-indexing freshness, and request responsiveness — so that I can spot and
  triage operational problems.
    Acceptance (Given/When/Then):
      - Given the platform is running, When I open the health view, Then I see current operational
        indicators with their recent trend, refreshed at a stated cadence.

Functional requirements:
- FR-001: The system MUST present admins an organization overview covering at least total learners,
  active learners, enrollment trend, course-completion rate, and role distribution.
- FR-002: The system MUST present instructors analytics scoped to only the courses they own, covering
  enrollment, completion, average progress, at-risk/inactive learners, and assessment performance.
- FR-003: The system MUST let users filter every report by a date range and other relevant dimensions
  (e.g. course, cohort) and recompute figures for the chosen filters.
- FR-004: The system MUST support cohort analysis that groups learners (e.g. by enrollment period or
  course) and compares their progress and completion.
- FR-005: The system MUST compute every metric from only the requesting user's organization and never
  expose another organization's figures.
- FR-006: The system MUST refuse a user access to analytics for resources they are not authorized to
  view (e.g. an instructor viewing a course they do not own).
- FR-007: The system MUST let a user export any report they can view as a downloadable file whose
  contents match the on-screen figures for the same filters.
- FR-008: The system MUST prepare large exports in the background and notify the requester when the
  file is ready, without blocking their current screen.
- FR-009: The system MUST ensure that producing reports and exports does not degrade the responsiveness
  of everyday transactional actions (enrolling, submitting, grading, viewing content).
- FR-010: The system MUST provide admins a platform-health view of operational indicators — background-
  job throughput and failures, cache effectiveness, search-indexing freshness, and request
  responsiveness — with their recent trend.
- FR-011: The system MUST present reported figures using the viewer's language, timezone, and locale-
  appropriate number/currency formatting.
- FR-012: The system MUST never expose personal data in any figure or export beyond what the viewer is
  authorized to see, and MUST omit or aggregate personal data where the report does not require it.
- FR-013: The system MUST state, for each figure, how current it is (live versus periodically
  refreshed) so users can trust what they read. [NEEDS CLARIFICATION: which metrics are expected live
  versus periodically refreshed, and the maximum acceptable staleness for each.]
- FR-014: The system MUST record when a report or export is generated and by whom, as a sensitive
  reporting action.
- [NEEDS CLARIFICATION: the exact core metric set required per role for first release.]
- [NEEDS CLARIFICATION: the required export file formats (e.g. comma-separated values, spreadsheet,
  document) for first release.]

Key entities (plain-language business concepts):
- Metric: a named, measurable figure (e.g. completion rate) computed over a scope and time window;
  relates to an organization and, where applicable, a course or cohort.
- Report: a named collection of metrics plus the filters used to produce them; viewable on screen and
  exportable; belongs to exactly one organization.
- Cohort: a defined group of learners (e.g. by enrollment period or course) used to compare outcomes.
- Rollup: a pre-aggregated summary of activity over a time period, refreshed on a schedule, used to
  answer reports quickly.
- Activity signal: a recorded learning or platform event (enrollment, completion, submission, grade,
  job outcome) that feeds metrics and rollups.
- Export request: a user's request to produce a report as a downloadable file, with its status (queued,
  ready, failed) and the filters it was run with.
- Health indicator: an operational measure of platform behavior (job throughput/failures, cache
  effectiveness, indexing freshness, request responsiveness) with a recent trend.

Success criteria (measurable, user-observable, zero technology nouns):
- SC-001: An admin can open the organization overview and see all required headline figures in 1 step,
  with the dashboard rendering in under 2 seconds for an organization of up to 100,000 enrollments.
- SC-002: 95% of dashboard views with a chosen date range return figures in under 3 seconds.
- SC-003: 100% of figures and exports reflect only the viewer's own organization, verified across at
  least 2 organizations with overlapping activity.
- SC-004: While the heaviest reports run, everyday transactional actions stay within 5% of their normal
  response time.
- SC-005: An export's contents match the on-screen figures for the same filters in 100% of checked
  cases.
- SC-006: 95% of large background exports are ready, with the requester notified, within 5 minutes.
- SC-007: Periodically-refreshed figures are no more than 15 minutes stale at any time.
- SC-008: The platform-health view reflects operational indicators updated at least once per minute.
- SC-009: 0 instances of an instructor viewing analytics for a course they do not own across the test
  suite.

Assumptions:
- Assumes feature 002 (database foundation) is already delivered (provides the data store, read-replica
  routing for heavy reporting, soft-delete and append-only conventions).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides background job
  processing, scheduled ticks, the activity-event backbone, and a dedicated reporting/ingestion work
  mode).
- Assumes feature 006 (tenancy & organizations) is already delivered (provides organization scoping and
  isolation that every figure relies on).
- Assumes features 015/016/017/018/019/020 supply the underlying enrollment, progress, assessment,
  submission, grading, and certificate activity that metrics summarize; where an upstream feature is
  not yet delivered, its metrics are simply absent rather than incorrect.
- Defaults pending clarification: reports default to the viewer's organization and a trailing 30-day
  window; figures default to periodically refreshed unless stated live; exports default to a tabular
  file format.
- Heavy reporting is served from a non-transactional copy of the data so it cannot contend with
  everyday actions; real-time figures are limited to a small set agreed at clarification.

Implements ANL, OBS; satisfies Articles IX, VII, XIII.
