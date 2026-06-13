The polished internal admin console for the Lumen platform: a single, role-gated place where an
organization's administrators see how their organization is doing, manage its people and their access,
review a tamper-evident record of sensitive actions, run reports, configure outside-system connections,
and watch platform health — calm, fast, accessible, light or dark — so they can operate the platform
confidently without ever seeing personal data they are not entitled to.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an organization admin, I want a single admin home that shows my organization's headline
  health — people, enrollments, completion, and any items needing attention — and lets me navigate to
  every admin area, so that I can get oriented and act in one place.
    Acceptance (Given/When/Then):
      - Given I sign in with an admin role, When I open the admin console, Then I land on an overview
        showing my organization's key figures and a navigation to Users, Access & Roles, Audit, Reports,
        Integrations, and Platform health, with the current organization shown in the top bar.
      - Given I sign in without an admin role, When I try to open any admin area, Then I am refused and
        shown no admin data.
      - Given every figure on screen, When I read them, Then they reflect only my own organization.
- P2: As an organization admin, I want to manage the people in my organization — find a person, view
  their profile summary, invite new people with a role, and change or revoke someone's access — so that
  I can keep the right people with the right permissions.
    Acceptance (Given/When/Then):
      - Given a list of people in my organization, When I search or filter it, Then I see only people in
        my organization and can open any one of them.
      - Given the access-and-roles area, When I change a person's role or revoke their access, Then the
        change takes effect, the person's sessions are ended where required, and the action is recorded
        as sensitive.
      - Given I invite someone with a chosen role, When the invitation is sent, Then a pending invitation
        appears and the action is recorded.
- P2: As an organization admin, I want a read-only audit and compliance view of sensitive actions —
  who did what, when — with filters and the ability to drill into an entry, so that I can investigate
  and demonstrate compliance, without any personal data being exposed beyond what I am entitled to see.
    Acceptance (Given/When/Then):
      - Given recorded sensitive actions, When I open the audit view and filter by actor, action type,
        or date range, Then I see matching entries scoped to my organization with personal data redacted
        to what I am authorized to view.
      - Given any audit entry, When I view it, Then I can read its details but cannot edit or delete it.
- P3: As an organization admin, I want to view reports and platform health — enrollment and completion
  trends, role distribution, and operational indicators such as background-work throughput, search
  freshness, and request responsiveness — and export a report, so that I can steer outcomes and triage
  problems.
    Acceptance (Given/When/Then):
      - Given reporting data exists, When I open Reports, Then I see the available reports for my
        organization and can filter and export one as a file.
      - Given the platform is running, When I open Platform health, Then I see current operational
        indicators with their recent trend, refreshed at a stated cadence.
- P3: As an organization admin, I want to manage outside-system connections — view configured
  integrations and their delivery activity, and manage access keys — so that I can connect and govern
  third-party systems safely.
    Acceptance (Given/When/Then):
      - Given configured integrations, When I open Integrations, Then I see each connection, its recent
        delivery successes and failures, and can manage access keys, with secret values never shown in
        full after creation.

Functional requirements:
- FR-001: The system MUST present admins a single console whose every area is reachable from a persistent
  navigation, with the current organization always visible.
- FR-002: The system MUST allow access to the admin console, and to each area within it, only to people
  holding an admin-level role for the organization, and MUST refuse everyone else without revealing any
  admin data.
- FR-003: The system MUST present an organization overview of headline figures (at least people,
  enrollments, completion, and items needing attention) computed from only the viewer's organization.
- FR-004: The system MUST let admins find, filter, and open the people in their organization, and never
  surface people from another organization.
- FR-005: The system MUST let admins invite a person with a chosen role and show pending invitations.
- FR-006: The system MUST let admins change or revoke a person's role/access, ending the person's active
  sessions where the change requires it.
- FR-007: The system MUST record every access change, invitation, and other sensitive admin action as an
  entry in the tamper-evident record of sensitive actions.
- FR-008: The system MUST present a read-only view of sensitive-action records, filterable by actor,
  action type, and date range, scoped to the viewer's organization.
- FR-009: The system MUST prevent any editing or deletion of sensitive-action records from the console.
- FR-010: The system MUST redact personal data in every audit, report, and health view down to what the
  viewer is authorized to see, and MUST never display personal data the viewer is not entitled to.
- FR-011: The system MUST present reports and let admins filter and export a report as a downloadable
  file whose contents match the on-screen figures for the same filters.
- FR-012: The system MUST present a platform-health view of operational indicators (background-work
  throughput and failures, search freshness, request responsiveness, and similar) with their recent
  trend and a stated refresh cadence.
- FR-013: The system MUST present configured outside-system connections with their recent delivery
  successes and failures, and let admins manage access keys without ever revealing a secret value in
  full after it is created.
- FR-014: The system MUST present clear empty, loading, error, and permission-denied states for every
  area, and MUST surface a refused action as a recoverable message rather than a dead end.
- FR-015: The system MUST present all figures, dates, and amounts in the viewer's language, timezone,
  and locale-appropriate number/currency formatting.
- FR-016: The system MUST be operable by keyboard and assistive technology throughout, offer light and
  dark appearance, and reduce motion when the viewer prefers it.
- FR-017: The system MUST keep displayed data current by re-reading from the source of truth rather than
  showing stale figures, and MUST indicate how current each periodically-refreshed figure is.
- [NEEDS CLARIFICATION: which admin areas and reports are in the first-release MVP versus later.]
- [NEEDS CLARIFICATION: the exact redaction rules per admin role for audit, reports, and people views.]
- [NEEDS CLARIFICATION: whether a platform super-admin / cross-organization view is in scope here or
  deferred, given this console is framed per-organization.]

Key entities (plain-language business concepts):
- Admin console: the role-gated internal application an organization's administrators use; presents the
  areas below for exactly one organization at a time.
- Admin area: a navigable section of the console (Overview, Users, Access & Roles, Audit, Reports,
  Integrations, Platform health), each governed by the viewer's role.
- Organization context: the current organization the admin is operating within, shown in the top bar and
  applied to every figure and action.
- Person record (admin view): a summary of a person in the organization (identity, role, access status)
  as shown to an authorized admin, with personal data limited to the viewer's entitlement.
- Access change: an admin action that grants, changes, or revokes a person's role or access; recorded as
  a sensitive action.
- Invitation: a pending request for a person to join the organization with a chosen role.
- Sensitive-action record (audit view): a read-only, tamper-evident entry describing who did what and
  when, with personal data redacted to the viewer's entitlement.
- Report: a named, filterable, exportable collection of figures for the organization.
- Health indicator: an operational measure of platform behavior with a recent trend and refresh cadence.
- Integration / access key: a configured outside-system connection and its managed credentials, whose
  secret values are never shown in full after creation.

Success criteria (measurable, user-observable, zero technology nouns):
- SC-001: A signed-in admin reaches any admin area from the overview in 1 navigation step, with each
  area rendering its first meaningful content in under 2 seconds for an organization of up to 100,000
  people.
- SC-002: 100% of admin areas refuse non-admin users and reveal zero admin data, verified across at
  least 2 distinct non-admin roles.
- SC-003: 100% of figures, lists, audit entries, reports, and health data reflect only the viewer's own
  organization, verified across at least 2 organizations with overlapping activity.
- SC-004: 0 instances across the test suite of personal data being shown beyond the viewer's entitlement
  in any audit, report, people, or health view.
- SC-005: 0 successful attempts across the test suite to edit or delete a sensitive-action record from
  the console.
- SC-006: An exported report's contents match the on-screen figures for the same filters in 100% of
  checked cases.
- SC-007: The platform-health view reflects operational indicators updated at least once per minute and
  states each indicator's recency.
- SC-008: Every interactive screen passes automated accessibility checks with 0 critical violations and
  is fully operable by keyboard, in both light and dark appearance.
- SC-009: After a successful access change or invitation, the corresponding record appears in the audit
  view within 5 seconds in 95% of cases.
- SC-010: 95% of admin list views (people, audit, integrations) return their first page in under 2.5
  seconds at up to 100,000 records, with paging through results.

Assumptions:
- Assumes feature 005 (frontend foundation) is already delivered (provides the admin application shell,
  navigation, access-protected screens, live data refresh, theming and language scaffolding, and the
  design system consumption).
- Assumes feature 008 (auth, identity & authorization) is already delivered (provides sign-in, the role
  model, resource-scoped permissions, sessions/revocation, and the access-and-roles capabilities the
  Users and Access areas drive).
- Assumes feature 025 (audit logging) is already delivered (provides the tamper-evident, append-only
  record of sensitive actions and its redaction-aware lookup the Audit view reads).
- Assumes feature 027 (analytics & reporting) is already delivered (provides the organization overview
  figures, reports, exports, and platform-health indicators the Overview, Reports, and Health views
  render).
- Assumes feature 028 (integrations & webhooks) is already delivered (provides configured connections,
  their delivery activity, and access-key management the Integrations area presents).
- This console is framed per-organization; any cross-organization super-admin surface is out of scope
  here unless clarified in. This feature assembles and polishes existing admin capabilities into the
  console experience and does not introduce new business rules of its own; all data and actions are
  served by the features above.

Implements UX-A, A11Y; satisfies Articles XVI, XIX.
