Organizations are the top-level container of the platform: every learner, instructor, course, and
record belongs to exactly one organization, and the platform serves many organizations side by side
without any of them ever seeing another's data. An organization administrator can set up their
organization's profile, branding, internal structure (departments / sub-units), and the policies that
govern how their organization behaves — so that each organization runs as its own self-contained,
branded space within the shared platform.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an organization administrator, I want to view and edit my organization's profile
  (display name, unique handle, contact details, locale/timezone defaults) and branding (logo, theme
  colors, accent), so that my organization presents a consistent, recognizable identity to its members.
    Acceptance (Given/When/Then):
    - Given I administer organization A, When I update its display name and branding, Then the change is
      saved and shown to A's members and never appears for any other organization.
    - Given a handle already taken by another organization, When I try to claim it, Then the change is
      rejected with a clear reason and my existing handle is unchanged.
    - Given I administer organization A, When I attempt to view or edit organization B, Then I am denied
      and no detail about B is revealed.
- P2: As an organization administrator, I want to create and manage departments / sub-units within my
  organization, so that I can mirror my real internal structure and later scope people and courses to a
  unit.
    Acceptance (Given/When/Then):
    - Given my organization, When I create a department with a name (and optional parent unit), Then it
      appears in my organization's structure and is isolated to my organization.
    - Given a department that still contains members or sub-units, When I try to delete it, Then I am
      warned and the deletion is prevented until it is empty or reassigned.
    - Given two departments in different organizations, When either is listed, Then neither organization
      can see the other's departments.
- P3: As an organization administrator, I want to configure my organization's tenant-level policies
  (the subset the platform marks as organization-configurable), so that platform behavior matches my
  organization's rules within the platform's allowed limits.
    Acceptance (Given/When/Then):
    - Given a configurable policy with platform-defined allowed values, When I set a value within range,
      Then it is saved and takes effect for my organization only.
    - Given a value outside the platform-allowed range, When I save, Then it is rejected with the
      permitted range stated and the previous value is retained.

Functional requirements:
- FR-001: The system MUST represent each organization as a distinct record with a stable identifier, a
  display name, a globally unique human-readable handle, contact details, lifecycle status
  (active / suspended / archived), and default locale and timezone.
- FR-002: The system MUST guarantee that every member, course, department, and other organization-scoped
  record belongs to exactly one organization, and MUST never expose or allow modification of one
  organization's data to anyone acting in another organization.
- FR-003: The system MUST allow an organization administrator to view and update their own
  organization's profile and branding (logo reference, theme/accent colors, light and dark
  appearance), and MUST surface that branding to that organization's members.
- FR-004: The system MUST enforce that organization handles are unique across the whole platform and
  reject any attempt to claim a handle already in use, leaving the prior handle intact.
- FR-005: The system MUST let an organization administrator create, rename, restructure, and remove
  departments / sub-units within their own organization. [NEEDS CLARIFICATION: department depth — flat
  list of units, or nested hierarchy with a maximum nesting depth?]
- FR-006: The system MUST prevent removal of a department that still has members or child units,
  requiring it to be emptied or reassigned first.
- FR-007: The system MUST expose a defined set of organization-configurable policies, each with
  platform-defined allowed values, and MUST reject configuration outside those bounds while keeping the
  prior value. [NEEDS CLARIFICATION: exact catalog of tenant-configurable policies — e.g. self-signup
  allowed, default member role, branding override allowed, fair-use limits.]
- FR-008: The system MUST determine which organization a given request acts within explicitly and
  unambiguously, and MUST reject any request whose organization cannot be resolved or that targets an
  organization the actor is not authorized for. [NEEDS CLARIFICATION: organization resolution mechanism
  — distinct address/handle per organization, an organization selector after sign-in, or both.]
- FR-009: The system MUST record every change to organization profile, branding, structure, status, and
  policy as a reviewable, tamper-evident administrative event attributable to the acting administrator.
- FR-010: The system MUST allow a platform-level administrator to create, suspend, and archive
  organizations, and MUST block normal operation for a suspended or archived organization while
  retaining its data.
- FR-011: The system MUST apply per-organization fair-use limits so that one organization's activity
  cannot degrade service for others.
- FR-012: The system MUST list an actor's organizations and structure with predictable ordering and
  paging so large organizations remain navigable.

Key entities (plain-language business concepts, with key attributes/relationships):
- Organization: the tenant; has display name, unique handle, contact details, lifecycle status, default
  locale/timezone; owns branding, departments, and policy settings; is the isolation boundary for all
  other records.
- Branding: an organization's visual identity — logo, theme and accent colors, light/dark appearance;
  belongs to exactly one organization.
- Department / Sub-unit: an internal grouping within one organization; has a name and an optional parent
  unit; people and courses can later be scoped to it.
- Organization Policy Setting: a named, organization-configurable rule with a value bounded by
  platform-defined allowed values; belongs to one organization.
- Organization Membership of an actor: the link establishing which organization(s) an administrator may
  act within and in what capacity (capacity model is provided by the authorization feature).

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 100% of organization-scoped records created in any flow are attributable to exactly one
  organization, with zero records readable or writable across organizations in testing.
- SC-002: An organization administrator can complete first-time setup (profile + branding + first
  department) in no more than 5 distinct save actions.
- SC-003: Attempting to claim an already-used handle is rejected 100% of the time, with the prior handle
  preserved.
- SC-004: Any attempt to view or modify another organization's data is denied in 100% of attempts and
  reveals zero attributes of the other organization.
- SC-005: 95% of organization-profile and structure views return within 1 second for organizations of
  up to 50 departments.
- SC-006: 100% of organization profile, branding, structure, status, and policy changes appear in the
  administrative review trail attributed to the acting administrator within 5 seconds.
- SC-007: Updated branding is reflected for that organization's members within 60 seconds and for no
  other organization at any time.

Assumptions:
- This is the first business feature after bootstrap; it depends only on the delivered platform
  foundation (request handling and error semantics, data persistence with soft-delete and append-only
  administrative trail support, and the shared building blocks), not on any later feature.
- The detailed capacity/role of an administrator within an organization is supplied by the
  authorization feature (008); this feature defines the organization, its structure, and isolation, and
  assumes the platform can already identify the acting administrator.
- Default new organizations start in active status with a single default department unless the
  configurable policy specifies otherwise; defaults are English locale and India timezone unless changed.
- Open questions captured above as [NEEDS CLARIFICATION] (organization resolution, department depth,
  policy catalog) are resolved in clarify before planning.

Implements TEN; satisfies Articles IV, XII.
