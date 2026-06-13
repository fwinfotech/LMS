People have a managed profile (name, avatar, contact details, language/timezone/notification preferences) that they control, and organization admins can invite, list, and manage the people in their organization with an assigned role — all while every piece of personal data is captured only when the person has given the required permission.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a member of an organization, I want to view and edit my own profile — display name, avatar, contact details, and preferences (language, timezone, notification choices) — so that the platform shows my information correctly and addresses me in my own way.
    Acceptance (Given/When/Then):
    - Given I am a signed-in member, When I open my profile, Then I see my current name, avatar, contact details, and preferences.
    - Given I edit my display name and preferences and save, When I revisit my profile, Then the saved values are shown.
    - Given I attempt to save a contact detail or other personal field that requires permission and I have not granted that permission, When I save, Then the system refuses to store that field and tells me which permission is missing.
- P2: As an organization admin, I want to invite a new person by their contact address and assign them a role, so that they can join my organization with the right level of access from day one.
    Acceptance (Given/When/Then):
    - Given I am an admin, When I send an invitation with a role to a contact address, Then a pending invitation is created and the invitee is notified to accept it.
    - Given an invitation is pending, When the invitee accepts within the validity window, Then a member account is created in my organization with the assigned role and the invitation is marked accepted.
    - Given an invitation has passed its validity window or was revoked, When the invitee tries to accept, Then acceptance is refused and the invitation shows as expired or revoked.
    - Given I send the same invitation contact again before it is accepted, When I resend, Then no duplicate pending invitation is created.
- P3: As an organization admin, I want to browse, search, and filter the people in my organization and update their role or active status, so that I can keep membership and access accurate over time.
    Acceptance (Given/When/Then):
    - Given my organization has many members, When I open the people list, Then I see a paged, searchable, filterable list scoped to only my organization.
    - Given I change a member's role or deactivate a member, When I save, Then the change takes effect and a record of the sensitive change is kept.
    - Given a member is deactivated, When they attempt to use the platform, Then they are treated as having no active membership in my organization.

Functional requirements:
- FR-001: The system MUST let each member view their own profile, including name, avatar, contact details, and preferences.
- FR-002: The system MUST let each member edit their own display name, avatar, contact details, and preferences and persist the changes.
- FR-003: The system MUST capture, store, or update any personal-data field only when the person has granted the permission required for that field; absent that permission the system MUST refuse to store the field and clearly state which permission is missing.
- FR-004: The system MUST let a member set preferred language, timezone, and notification choices, and MUST make these available to other parts of the platform that personalize content and messages.
- FR-005: The system MUST validate that a contact address is well-formed and that a member's primary contact address is unique within the organization before saving.
- FR-006: The system MUST let an organization admin invite a person by contact address with an assigned role, creating a pending invitation that the invitee can accept.
- FR-007: The system MUST notify an invitee that they have been invited and provide a safe way to accept.
- FR-008: The system MUST enforce an invitation validity window and refuse acceptance after expiry; the system MUST let an admin revoke a pending invitation, after which it can no longer be accepted.
- FR-009: The system MUST treat a repeated invitation to the same unaccepted contact as the same invitation, never creating a duplicate pending invitation.
- FR-010: The system MUST create a member account in the inviting organization, with the assigned role, only when a valid invitation is accepted.
- FR-011: The system MUST let an organization admin list, search, filter, and page through the people in their own organization, and MUST never reveal people belonging to another organization.
- FR-012: The system MUST let an organization admin change a member's role and activate or deactivate a member, with the change taking immediate effect.
- FR-013: The system MUST record sensitive people-management actions (role change, activation/deactivation, invitation issued/accepted/revoked) in a durable, tamper-evident record without exposing personal data to those reviewing the record.
- FR-014: The system MUST ensure that profile edits and admin people-management actions are permitted only for the appropriate role (a member edits only their own profile; only an admin manages other people in their organization).
- FR-015: The system MUST honor a person's request to have their personal data made unreadable (erasure) by no longer exposing their personal fields, while keeping required tamper-evident records intact. [NEEDS CLARIFICATION: is data-subject erasure for a profile triggered within this feature or delegated entirely to the compliance feature?]
- FR-016: The system MUST present profile and people-management screens that are usable in light and dark appearance, reduced-motion friendly, accessible, and shown in the person's chosen language and timezone.
- FR-017: The system MUST keep all profile and people-management actions safe to retry, so that a repeated save or invite does not create duplicate or conflicting records. [NEEDS CLARIFICATION: which avatar image formats and maximum image size are permitted?]

Key entities (plain-language business concepts, with key attributes/relationships):
- Person/Member: an individual who belongs to exactly one organization; carries display name, avatar reference, contact details, preferences (language, timezone, notification choices), active status, and an assigned role. Identified by a unique contact address within the organization.
- Profile: the self-managed view of a member's personal information and preferences, owned and edited by that member.
- Invitation: a pending request to join an organization, addressed to a contact, carrying the role to assign, an issuer, a validity window, and a state (pending, accepted, expired, revoked).
- Preference Set: a member's language, timezone, and notification choices that personalize the platform's content and messages.
- Permission Grant (referenced): the record, owned by the compliance capability, that says whether a member has allowed a given personal-data field to be captured.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A member can locate and update their display name and at least one preference, then see the change reflected, in 3 actions or fewer.
- SC-002: 95% of profile saves complete and are visible to the member within 2 seconds.
- SC-003: An admin can invite a new person with a role in 4 actions or fewer, and the invitee can accept and reach their new account in 3 actions or fewer.
- SC-004: 100% of attempts to save a permission-required personal field without the matching permission are refused, and the missing permission is named to the member every time.
- SC-005: 100% of people lists and searches return only members of the requesting admin's own organization, with zero cross-organization records, across 1000+ test queries.
- SC-006: An admin can find a specific member in an organization of 5,000 members within 1 search and reach their record in 2 actions or fewer.
- SC-007: 100% of role changes, activations/deactivations, and invitation lifecycle events produce a durable record reviewable without exposing the member's personal data.
- SC-008: Repeating the same invitation or profile save produces exactly 1 resulting record (0 duplicates) in 100% of retry tests.

Assumptions:
- Assumes feature 008 is already delivered (provides accounts, authenticated sessions, the role model, and resource-scoped authorization that this feature relies on for identifying the current member and gating admin actions).
- Assumes feature 009 is already delivered (provides the permission/consent ledger and the rule that protected personal-data flows are denied when permission is absent, plus the data-subject-rights path used for erasure).
- Assumes feature 006 is already delivered (provides the organization to which each member belongs and the isolation rule that every member record lives in exactly one organization).
- Assumes feature 007 is already delivered (provides the available languages, timezone rendering, and locale-aware formatting consumed by member preferences).
- Assumes avatar images are stored and served through the platform's media capability; if media is not yet available, avatar storage is deferred. [NEEDS CLARIFICATION: should avatars depend on the media feature (013) or use a simple inline image until media ships?]
- Default invitation validity window is 7 days unless an organization policy overrides it; default preferences are the organization's locale and Indian Standard Time.
- The notification that reaches an invitee is delivered by the platform's notification capability when available; until then a direct acceptance link is provided.

Implements USR; satisfies Articles VI, XII.
