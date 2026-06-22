# Feature Specification: Identity, Organizations & Access Control

**Feature Branch**: `001-identity-orgs-access`

**Created**: 2026-06-11

**Status**: Draft

**Input**: User description: "Build identity, organization, and access-control foundations for VideoMeet so specialist organizations can onboard their teams with proper separation of duties. Specialist businesses (clinics, firms, training providers) must keep roles distinct — a practitioner, a receptionist, and an accountant should not have the same privileges. Clients/participants must be able to join without the overhead of full accounts."

## Overview

This feature establishes who can exist in VideoMeet (accounts, guests), how they group (organizations, memberships), and what each person may do (roles and permissions). It is the foundation every other feature depends on: meetings, lobbies, recordings, files, audit, and billing all key off the identities, organizations, and role checks defined here.

Specialist organizations (therapy practices, law firms, clinics, training providers) need strict separation of duties — the person who runs sessions, the person who manages staff, the person who handles money, and the person who audits compliance must hold distinct, non-overlapping privileges. At the same time, the organization's clients must be able to join a session from a link with no account at all, while still being attributable in compliance records.

### Scope

- Account sign-up and invitation-based onboarding (invite by email; invitee sets up an account and lands in the inviting organization with the granted role).
- Organization creation; the account that creates an organization becomes its Owner.
- Role-based access control with six roles: Owner, Admin, Host/Practitioner, Assistant, Participant/Client, Read-only Auditor — each with an enumerated permission set (see permission matrix); Auditor is strictly read-only everywhere.
- Visibility scoping: Hosts/Practitioners see only their own meetings and client interactions; Admins see org-wide configuration and logs; Owners additionally control billing.
- Domain-based invite restrictions (e.g., only `@firm.com` addresses may be invited or auto-join) for firms and institutions.
- Multi-factor authentication (MFA) required for Owner and Admin; password policy, sign-in protection, and self-service account recovery for all account-holders.
- Audit-ready invite tracking: who invited whom, when, the role granted, and whether the invite was accepted, expired, or revoked.
- Guest identity: participants/clients join meetings by link without creating an account, while remaining attributable in logs.

### Out of Scope

- **SSO (SAML/OIDC) and SCIM provisioning** — explicitly V2 per the product blueprint. The role/permission model defined here must not block them (see Assumptions), but no SSO/SCIM behavior is specified or built now.
- **Simultaneous multi-organization membership** — an account belongs to exactly one active organization at MVP. The membership model is shaped so multi-org can be added later without rework (see Clarifications C2).
- **Meeting creation, join links for meetings, and the lobby experience** — features 002 and 003. This feature defines guest *identity and attribution*; the meeting-scoped join mechanics belong to those features.
- **The audit log storage backbone itself** — feature 009. This feature defines *which* identity/access events must be recorded and with what fields.
- **Billing actions** — feature 015. This feature only reserves the Owner-exclusive permission slot for them.
- **Additional MFA factors** (SMS/email one-time codes, hardware keys) — deferred; see Clarifications C4.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Owner creates an organization and invites the team (Priority: P1)

A practice owner signs up, creates an organization, and invites team members by email, assigning each invitee a role (Admin, Host/Practitioner, Assistant, Participant/Client, or Auditor). Each invitee receives an invitation, sets up their account, and lands inside the inviting organization holding exactly the granted role.

**Why this priority**: Nothing else in the product can happen until an organization with role-separated members exists. This is the entry point for every customer.

**Independent Test**: Can be fully tested by signing up a fresh account, creating an organization, enrolling MFA (the FR-028 prerequisite for privileged actions such as inviting), sending an invite for each role, and accepting each invite from a clean account — delivering a working multi-role organization.

**Acceptance Scenarios**:

1. **Given** a visitor with no account, **When** they sign up with email and a compliant password and create an organization, **Then** the organization exists, the visitor's account holds the Owner role in it, and the events are recorded in the audit trail.
2. **Given** an Owner of an organization, **When** they invite `colleague@example.com` with the role Host/Practitioner, **Then** an invitation is created in "pending" state recording inviter, invitee email, role, and creation time, and an invitation message is sent to that address.
3. **Given** a pending invitation for Host/Practitioner, **When** the invitee opens the invitation and completes account setup, **Then** their account becomes an active member of the inviting organization with exactly the Host/Practitioner role, and the acceptance (who, when, role) is recorded.
4. **Given** a pending invitation, **When** the Owner or an Admin revokes it before acceptance, **Then** the invitation can no longer be used to join, and the revocation (actor, target, timestamp) is recorded.
5. **Given** a pending invitation older than its validity period, **When** the invitee attempts to accept it, **Then** acceptance is refused with a clear "invitation expired" outcome, the expiry is reflected in the invite's status, and the attempt is recorded.
6. **Given** an invitee whose email already has a VideoMeet account in another organization, **When** they accept the invitation, **Then** the system applies the single-active-organization rule (see Clarifications C2): they are told their account already belongs to an organization and must leave it before accepting, and no partial membership is created.

---

### User Story 2 - Role-based access control with strict scoping (Priority: P1)

Every signed-in member can perform only the actions enumerated for their role. A Host/Practitioner sees only their own meetings and client interactions; an Admin sees org-wide configuration and logs but not private session content; an Auditor can read everything they are entitled to but can never write; a Participant/Client manages only their own profile. Any out-of-role attempt is denied and the denial is recorded.

**Why this priority**: Separation of duties is the core compliance promise of the product. Shipping any other feature without enforced RBAC would violate the security-by-default principle.

**Independent Test**: Can be fully tested by creating one member per role in one organization and exercising every cell of the permission matrix — allowed actions succeed, disallowed actions are denied and logged.

**Acceptance Scenarios**:

1. **Given** a member holding any role, **When** they attempt an action their role does not permit, **Then** the action is denied with a clear "not permitted" outcome, no state changes, and the denial (actor, attempted action, target, timestamp) is recorded.
2. **Given** an Auditor, **When** they attempt any state-changing action anywhere in the product (edit a setting, invite, change a role, revoke, update anything beyond their own profile, sign-in credentials, sessions, and MFA), **Then** the attempt is blocked with no exceptions and the attempt is recorded.
3. **Given** a Host/Practitioner in an organization with other hosts, **When** they view their meetings and client interactions, **Then** they see only items they own or are assigned to — never another host's clients or sessions.
4. **Given** an Admin, **When** they view organization configuration, the member list, invitation history, and identity/access audit events, **Then** they can see all of it org-wide, but they cannot see private session content belonging to individual practitioners.
5. **Given** a permission or policy situation not explicitly covered by the matrix, **When** a member attempts the action, **Then** the system denies it and records the denial (default-deny).
6. **Given** an Owner or Admin changes a member's role, **When** the change takes effect, **Then** the member's allowed actions immediately reflect the new role (existing signed-in sessions included), and the change is recorded with actor, target, old role, and new role.

---

### User Story 3 - Client joins a meeting from a link with no account (Priority: P1)

A client receives a meeting link, opens it, enters a display name, and proceeds toward the session without ever creating an account or password. The organization can still attribute the guest's presence in logs: who they claimed to be, which meeting, when, and via which link.

**Why this priority**: Low-friction joining is a constitutional product principle; clients are often one-time visitors and every signup step loses sessions for customers. Guest identity must exist before meetings (002) and lobbies (003) can be built.

**Independent Test**: Can be fully tested by issuing a guest join authorization for a placeholder meeting context, completing the guest identification step without an account, and verifying an attributable guest record appears in logs.

**Acceptance Scenarios**:

1. **Given** a person with a valid meeting join link and no account, **When** they open the link, **Then** they are asked only for a display name (plus any compliance steps other features require) — never for account creation, password, or email verification.
2. **Given** a guest who has entered a display name, **When** they proceed, **Then** a guest identity record is created scoped to that meeting, capturing claimed display name, the link used, and timestamps, and that record is the attributable identity for all subsequent logs of that guest's actions.
3. **Given** the same guest disconnects and rejoins via the same link within the same meeting, **When** their join authorization is still valid, **Then** they are recognized as the same guest identity in logs rather than duplicated (see Clarifications C3).
4. **Given** a guest join authorization that has expired or been revoked (e.g., the meeting was cancelled), **When** the person opens the link, **Then** entry is refused with a clear explanation and no guest identity is created.
5. **Given** a guest identity, **When** any org member views logs that include the guest, **Then** the guest is shown as a guest (clearly distinguished from account-holders) with their claimed display name and meeting scope.

---

### User Story 4 - MFA required for privileged roles (Priority: P2)

Owners and Admins must enroll a second authentication factor (time-based codes from an authenticator app) before they can perform privileged actions. Each enrollee also receives single-use recovery codes for device loss. Members in other roles may enroll MFA voluntarily.

**Why this priority**: Privileged-account takeover is the highest-impact identity threat, but the org/RBAC core (P1) must exist first for "privileged action" to mean anything.

**Independent Test**: Can be fully tested by creating an Owner and an Admin without MFA, confirming privileged actions are blocked until enrollment, enrolling, and confirming actions then succeed and recovery codes work.

**Acceptance Scenarios**:

1. **Given** an Owner or Admin who has not enrolled MFA, **When** they attempt any privileged action (managing members, roles, invites, org settings, domain restrictions, billing), **Then** the action is blocked and they are directed to MFA enrollment; the block is recorded.
2. **Given** an Owner or Admin enrolling MFA, **When** they scan/enter the shared secret in an authenticator app and confirm with a valid time-based code, **Then** enrollment completes, a set of single-use recovery codes is shown exactly once, and the enrollment is recorded.
3. **Given** an enrolled Owner or Admin signing in, **When** they provide correct credentials, **Then** they must also provide a valid time-based code (or an unused recovery code) before the sign-in completes.
4. **Given** an enrolled member who lost their device, **When** they sign in using one of their unused recovery codes, **Then** the sign-in succeeds, that code is consumed and can never be used again, and the use is recorded.
5. **Given** a member who has consumed or lost their recovery codes, **When** they regenerate recovery codes (after authenticating), **Then** a new set is issued and all previous codes are invalidated; the regeneration is recorded.
6. **Given** an Owner (or Admin acting on a non-privileged member), **When** they reset a member's MFA so the member can re-enroll after device loss, **Then** the member's enrolled factor is removed, the member must re-enroll at next privileged-action attempt or sign-in (per their role's requirement), and the reset (actor, target, timestamp) is recorded.

---

### User Story 5 - Domain-restricted invites and joins (Priority: P2)

An Admin of a firm configures one or more allowed email domains (e.g., `firm.com`). From then on, member invitations to addresses outside the allowed domains are rejected at creation time, and any acceptance path re-validates the restriction.

**Why this priority**: Important control for firms and institutions, but meaningful only after invites (P1) exist.

**Independent Test**: Can be fully tested by configuring allowed domains on one organization, then attempting in-domain and out-of-domain invitations and acceptances.

**Acceptance Scenarios**:

1. **Given** an organization with allowed domains `firm.com`, **When** an Owner/Admin attempts to invite `someone@gmail.com` as a member, **Then** the invitation is rejected with a clear explanation, nothing is sent, and the rejected attempt is recorded.
2. **Given** an organization with allowed domains configured, **When** an Owner/Admin invites `partner@firm.com`, **Then** the invitation proceeds normally.
3. **Given** a pending invitation created before a domain restriction was added, and the invitee's address is now out-of-domain, **When** the invitee attempts to accept, **Then** acceptance is refused and the refusal is recorded (restriction re-validated at acceptance).
4. **Given** domain matching, **When** addresses differ only by letter case (e.g., `Jane@Firm.com`), **Then** matching is case-insensitive on the domain; subdomains (e.g., `mail.firm.com`) are not matched unless explicitly listed (see Clarifications C5).
5. **Given** an organization, **When** an Owner/Admin adds or removes an allowed domain, **Then** the change is recorded with actor, old value, and new value.
6. **Given** guest meeting joins, **When** a domain restriction is configured, **Then** it applies to *member* invitations and member joining only — guests joining meetings by link are governed by meeting-level admission controls (features 002/003), not by the member domain restriction (see Clarifications C5).

---

### User Story 6 - Password policy, sign-in protection & self-service recovery (Priority: P2)

Every account-holder sets a password that meets the organization-independent platform policy, is protected from brute-force attempts by lockout, and can recover access on their own via an email-based reset — without contacting support.

**Why this priority**: Baseline account security and support-cost control; depends on accounts (P1) existing.

**Independent Test**: Can be fully tested by creating an account and exercising password rules, failed-sign-in lockout, and the full reset flow.

**Acceptance Scenarios**:

1. **Given** a person choosing a password (at sign-up, reset, or change), **When** the password is shorter than 12 characters, longer than 128 characters, or appears on the platform's known-compromised-password list, **Then** it is rejected with a clear, specific reason; otherwise it is accepted (no arbitrary composition rules, no forced periodic rotation — see Clarifications C6).
2. **Given** an account, **When** 5 consecutive sign-in attempts fail, **Then** further attempts are blocked for a cooling-off period of 15 minutes, the lockout is recorded, and the account owner is notified; a successful sign-in resets the counter.
3. **Given** an account-holder who forgot their password, **When** they request a reset, **Then** a single-use, time-limited reset link is sent to their account email, and using it lets them set a new compliant password; the request and completion are both recorded.
4. **Given** a password reset link, **When** it is used a second time or after expiry, **Then** the reset is refused.
5. **Given** a completed password reset or password change, **When** it takes effect, **Then** all other active sessions for that account are ended, and the account owner is notified.
6. **Given** an account with MFA enrolled, **When** the holder completes a password reset, **Then** MFA is still required at the next sign-in (a password reset never bypasses or removes MFA).

---

### User Story 7 - Audit-ready membership lifecycle (Priority: P3)

Admins and Auditors can review the complete lifecycle of organizational access: every invitation (pending/accepted/expired/revoked), every role change with old and new values, every membership revocation, and every privileged identity event (MFA enrollment/reset, lockouts, password resets) — each with actor, target, and timestamp.

**Why this priority**: The records are produced by stories 1–6; this story is the *consumption* surface that makes them reviewable. Valuable for compliance, but the product functions without the review screen for a short time.

**Independent Test**: Can be fully tested by performing a scripted sequence of invites, role changes, and revocations, then verifying the review surface lists every event with correct fields and that Auditors can read but not modify anything.

**Acceptance Scenarios**:

1. **Given** an organization with invitation and role-change history, **When** an Admin or Auditor views the access history, **Then** every invite shows inviter, invitee email, role granted, creation time, and current status (pending/accepted/expired/revoked) with status-change timestamps.
2. **Given** a role change occurred, **When** the history is viewed, **Then** the entry shows actor, target member, old role, new role, and timestamp.
3. **Given** a membership was revoked, **When** the history is viewed, **Then** the entry shows actor, target, timestamp, and the role held at revocation; the revoked person can no longer access any organization data from the moment of revocation.
4. **Given** an Auditor viewing any of these records, **When** they attempt to alter or delete one, **Then** no such capability exists for them and any forged attempt is denied and recorded.
5. **Given** two organizations, **When** members of one view any identity/access records, **Then** records of the other organization are never visible — including in invitation lookups by email.

---

### Edge Cases

- **Last Owner protection**: an organization must always have at least one Owner. Demoting or revoking the sole Owner is refused; ownership transfer (Owner grants Owner to another member, then may step down) is the supported path.
- **Invite to an address with a pending invite**: re-inviting the same email replaces the prior pending invitation (the old one is expired/superseded and recorded as such); two live invitations for one address in one organization cannot coexist.
- **Invitee declines or never responds**: invitations expire automatically after their validity period (default 7 days); expiry is recorded.
- **Self-targeting**: members cannot change their own role or revoke their own membership if doing so would violate Last-Owner protection; an Owner stepping down requires another Owner to exist.
- **Role change while invitation pending**: revoking the inviter's privileges does not retroactively invalidate invitations they sent; pending invites remain valid unless explicitly revoked or out-of-domain at acceptance.
- **Guest display-name collisions**: two guests claiming the same display name in one meeting remain distinct guest identities (attribution is by guest record, not by name); logs disambiguate them.
- **Concurrent role changes**: if two Admins change the same member's role at once, the outcome is one of the two requested roles (last write wins), and *both* changes appear in the history with their actors — never a merged or silent state.
- **Clock drift for time-based MFA codes**: codes within the standard adjacent time-step tolerance are accepted; outside that, rejected.
- **MFA lockout of the only Owner**: the sole Owner who loses both device and recovery codes follows the documented support-recovery path (out-of-band identity verification by the platform operator); this path is itself audited. No self-service backdoor exists.
- **Email address change**: changing an account email requires verification of the new address and is recorded; pending invitations are bound to the address they were sent to, not to any account.
- **Deactivated organization member with active session**: revocation takes effect immediately — active sessions of a revoked member are terminated, not honored until expiry.
- **Erasure requests vs. audit evidence**: when an account-holder or guest exercises erasure rights, profile data is erased/anonymized, but audit-trail entries are retained with a pseudonymous reference (see Clarifications C7) because they are compliance evidence the organization is legally entitled to keep.

## Requirements *(mandatory)*

### Functional Requirements

**Accounts & Authentication**

- **FR-001**: System MUST allow a person to create an account with an email address, a display name, and a password; the email address MUST be verified before the account can create an organization or accept an invitation.
- **FR-002**: System MUST enforce the platform password policy at every point a password is set: minimum 12 characters, maximum 128 characters, rejection of passwords found on a known-compromised-password list, no other composition requirements, and no forced periodic rotation.
- **FR-003**: System MUST temporarily lock sign-in for an account after 5 consecutive failed attempts for a 15-minute cooling-off period, record the lockout, and notify the account holder.
- **FR-004**: System MUST provide self-service password reset via a single-use, time-limited (60 minutes) link sent to the account's verified email; completing a reset MUST end all other active sessions and MUST NOT remove or bypass MFA.
- **FR-005**: System MUST maintain signed-in sessions that expire after inactivity (defaults: 7 days idle, 30 days absolute maximum), can be listed and individually ended by the account holder, and are all immediately terminated on password change/reset or membership revocation.
- **FR-006**: System MUST record every sign-in (success and failure), sign-out, lockout, password change/reset, and email change as identity events with actor, outcome, and timestamp.

**Organizations & Membership**

- **FR-007**: System MUST allow a verified account to create an organization; the creator automatically becomes that organization's Owner.
- **FR-008**: System MUST enforce that an account holds membership in at most one active organization at a time (MVP rule); the membership model MUST record the account↔organization relationship with role and status as a distinct concept so multiple memberships can be supported later without restructuring.
- **FR-009**: System MUST guarantee every organization has at least one Owner at all times: any role change or revocation that would remove the last Owner MUST be refused with a clear explanation.
- **FR-010**: System MUST isolate organizations completely: no member, guest, or query surface may ever expose another organization's users, roles, memberships, invitations, configuration, or events. Isolation MUST hold for every list, search, lookup, and export in this feature.
- **FR-011**: System MUST revoke a member's access immediately upon membership revocation, including terminating their active sessions.

**Roles & Permissions**

- **FR-012**: System MUST implement exactly six organization roles — Owner, Admin, Host/Practitioner, Assistant, Participant/Client, Read-only Auditor — each mapped to the enumerated permission set in the matrix below. A member holds exactly one role per organization.
- **FR-013**: System MUST evaluate every action against the actor's role and scope with default-deny: any action not explicitly permitted is denied, and the denial is recorded with actor, attempted action, target, and timestamp.
- **FR-014**: System MUST enforce that the Read-only Auditor role can never perform any state-changing action on organization data anywhere in the product, with no exceptions. (Auditors MAY still manage their own profile, sign-in credentials, sessions, and MFA — the FR-017 self-service row.)
- **FR-015**: System MUST scope Host/Practitioner visibility to their own meetings and client interactions; Assistants see only what they are assigned to support; Admins see org-wide configuration, membership, and logs but not practitioners' private session content; Owners hold Admin visibility plus exclusive billing control.
- **FR-016**: System MUST apply role changes immediately, including to the target's already-active sessions, and record actor, target, old role, new role, and timestamp.
- **FR-017**: Permission matrix — the following table is the authoritative enumeration of allowed actions for this feature's surface (✓ = allowed, blank = denied; "own" = only on the actor's own resources). Default-deny governs anything not listed:

  | Capability | Owner | Admin | Host/Practitioner | Assistant | Participant/Client | Auditor |
  |---|---|---|---|---|---|---|
  | Create an organization (becomes its Owner) | ✓* | ✓* | ✓* | ✓* | ✓* | ✓* |
  | View organization profile & settings | ✓ | ✓ | ✓ | ✓ | | ✓ |
  | Edit organization profile & settings | ✓ | ✓ | | | | |
  | Manage billing (details in feature 015) | ✓ | | | | | |
  | View member directory (names, roles, status) | ✓ | ✓ | ✓ | ✓ | | ✓ |
  | Invite member — any role incl. Owner/Admin | ✓ | | | | | |
  | Invite member — Host/Assistant/Participant/Auditor | ✓ | ✓ | | | | |
  | Change member role — grant/revoke Owner or Admin | ✓ | | | | | |
  | Change member role — non-privileged roles | ✓ | ✓ | | | | |
  | Revoke membership — Owner/Admin members | ✓ | | | | | |
  | Revoke membership — non-privileged members | ✓ | ✓ | | | | |
  | View invitation history & statuses | ✓ | ✓ | | | | ✓ |
  | Revoke a pending invitation | ✓ | ✓ | | | | |
  | Configure domain restrictions | ✓ | ✓ | | | | |
  | View identity/access audit events (org-wide) | ✓ | ✓ | | | | ✓ |
  | Issue & revoke guest join authorizations ("own" = for own meetings; meeting surface in 002+) | ✓ | ✓ | own | | | |
  | View guest identities & attribution records | ✓ | ✓ | own | | | ✓ |
  | Reset another member's MFA / force password reset | ✓ | ✓ (non-privileged members only) | | | | |
  | Manage own profile, password, sessions, MFA | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
  | View own meetings & client interactions (surface in 002+) | ✓ | ✓ (metadata only) | own | assigned | own | logs only |

  \* Any verified account may create a *new* organization, subject to the single-active-organization rule (FR-008): at MVP this is only possible for an account not currently a member of another organization.

**Invitations**

- **FR-018**: System MUST let permitted roles (per FR-017) invite a person by email with exactly one designated role; the invitation records inviter, invitee email, role granted, creation time, expiry time, and status (pending → accepted | expired | revoked | superseded).
- **FR-019**: System MUST deliver the invitation to the invitee's email and let the invitee accept it by setting up (or signing into) an account with the invited address; on acceptance the account becomes an active member with exactly the granted role.
- **FR-020**: Invitations MUST expire automatically 7 days after creation (configurable per organization between 1 and 30 days); expired invitations MUST NOT be usable and their expiry MUST be reflected in status.
- **FR-021**: System MUST allow permitted roles to revoke a pending invitation; revoked invitations MUST NOT be usable. Re-inviting an email with a live pending invitation MUST supersede the prior one.
- **FR-022**: System MUST re-validate all acceptance conditions at acceptance time (invitation status, expiry, domain restriction, single-active-organization rule) and refuse acceptance with a specific reason when any fails.
- **FR-023**: System MUST record every invitation lifecycle event (created, delivered-requested, accepted, expired, revoked, superseded, acceptance-refused) with actor, target, role, timestamp, and old/new status.

**Domain Restrictions**

- **FR-024**: System MUST let Owners/Admins configure zero or more allowed email domains per organization; when at least one is configured, member invitations to addresses outside the allowed domains MUST be rejected at creation and again at acceptance.
- **FR-025**: Domain matching MUST be case-insensitive and exact per labeled domain (subdomains are separate entries); the restriction applies to organization membership only, not to guests joining meetings by link.
- **FR-026**: System MUST record every change to the domain restriction configuration with actor, old value, new value, and timestamp, and record every invitation rejected by the restriction.

**Multi-Factor Authentication**

- **FR-027**: System MUST support MFA enrollment using time-based one-time codes compatible with standard authenticator apps, confirmed by a valid code before enrollment completes.
- **FR-028**: System MUST block Owners and Admins from performing any privileged action (every Owner/Admin-only row of FR-017) until they have completed MFA enrollment; the block MUST direct them to enrollment and be recorded.
- **FR-029**: System MUST require enrolled members to present a valid time-based code (or unused recovery code) at every sign-in after password verification.
- **FR-030**: System MUST issue 10 single-use recovery codes at enrollment, display them exactly once, allow authenticated regeneration (invalidating all prior codes), consume each code permanently on use, and record every recovery-code use and regeneration.
- **FR-031**: System MUST allow members in non-privileged roles to enroll MFA voluntarily with identical behavior.
- **FR-032**: System MUST allow an Owner (for any member) or an Admin (for non-privileged members) to reset a member's MFA enrollment so they can re-enroll; the reset MUST be recorded and MUST NOT itself grant access.
- **FR-033**: System MUST record all MFA lifecycle events (enrollment, failed/successful challenges, recovery-code use, regeneration, reset) with actor, target, and timestamp.

**Guest Identity**

- **FR-034**: System MUST let a person join a meeting through a time-limited, meeting-scoped join authorization without creating an account, providing only a claimed display name (plus compliance steps owned by other features).
- **FR-035**: System MUST create a guest identity record per guest per meeting capturing claimed display name, the join authorization used, organization and meeting scope, and timestamps; this record is the attributable identity for all of the guest's logged actions.
- **FR-036**: System MUST recognize a returning guest within the same meeting and valid authorization window as the same guest identity (no duplicate identities for reconnects); guests are NOT correlated across different meetings (see Clarifications C3).
- **FR-037**: System MUST refuse guest entry when the join authorization is expired, revoked, or otherwise invalid, with a clear explanation and without creating a guest identity.
- **FR-038**: System MUST visually and semantically distinguish guests from account-holding members everywhere identities appear (rosters, logs, histories).
- **FR-039**: Guest identity records MUST contain only the minimum data needed for attribution (claimed name, scope, timestamps) — no email, phone, or credentials may be required of guests by this feature.

**Audit & Privacy**

- **FR-040**: System MUST emit every event enumerated in FR-006, FR-016, FR-023, FR-026, FR-033, and denial events (FR-013) to the organization's tamper-evident audit trail (backbone delivered by feature 009; until it lands, events are captured through the same recording interface so no event is lost), each with actor, action, target, timestamp, old/new values where applicable, and a correlation identifier.
- **FR-041**: System MUST record a lawful basis for processing at data capture: account-holders consent to the platform terms at sign-up (recorded with timestamp and terms version); guest processing is recorded as necessary for delivering the service the organization requested (see Clarifications C7).
- **FR-042**: System MUST provide data-principal rights for account-holders: export of their profile and membership data, correction of profile data, and erasure of their account. Erasure anonymizes profile data while retaining audit-trail entries under a pseudonymous reference. Guests may exercise the same rights through the organization that ran the meeting.
- **FR-043**: System MUST never expose credentials, MFA secrets, recovery codes, or session identifiers in any log, export, or display; recovery codes and secrets are shown only at generation time to their owner.

### Key Entities

- **Account**: a person who signed up — verified email, display name, credential, MFA enrollment state, sessions. Exists independently of any organization.
- **Organization**: a tenant — name, settings, domain-restriction configuration, invitation-validity setting. The isolation boundary for all data.
- **Membership**: the account↔organization relationship — exactly one role, status (active/revoked), timestamps. One active membership per account at MVP; modeled as its own concept to allow several later.
- **Role**: one of the six fixed roles; each maps to the enumerated permission set in FR-017.
- **Invitation**: a pending offer of membership — inviter, invitee email, role granted, created/expiry timestamps, status (pending/accepted/expired/revoked/superseded), and full status history.
- **Domain Restriction**: an organization's list of allowed email domains for member invitations.
- **MFA Enrollment**: an account's enrolled time-based-code factor plus the set of unused single-use recovery codes (never displayable after issuance).
- **Session**: a signed-in presence of an account — created/last-active/expiry timestamps, revocable individually and in bulk.
- **Guest Identity**: a meeting-scoped, account-less identity — claimed display name, meeting/organization scope, join authorization reference, timestamps. The attribution anchor for guests in logs.
- **Identity/Access Event**: the audit record of any event in FR-040 — actor (account, guest, or system), action, target, old/new values, timestamp, correlation identifier.
- **Consent/Terms Acceptance**: the record that an account-holder accepted the platform terms — account, terms version, timestamp.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new customer can go from first visit to a working organization with at least one team member invited in under 5 minutes.
- **SC-002**: An invited team member completes onboarding — from opening the invitation email to acting inside the organization in their granted role — in under 3 minutes.
- **SC-003**: 100% of the permission matrix is enforced: for every role×capability cell, allowed actions succeed and disallowed actions are denied *and* produce a recorded denial event (verified by an exhaustive matrix test).
- **SC-004**: Zero cross-organization visibility: across every list, search, lookup, and export surface in this feature, members and guests of one organization can see no data of another (verified by an isolation test suite covering all surfaces).
- **SC-005**: A guest goes from opening a meeting link to an attributable, identified state in under 60 seconds with zero account-creation steps.
- **SC-006**: 100% of privileged actions attempted by un-enrolled Owners/Admins are blocked until MFA enrollment, and 100% of sign-ins by enrolled members require a second factor.
- **SC-007**: 100% of invitation lifecycle events, role changes, revocations, MFA lifecycle events, and access denials are present in the audit trail with actor, target, timestamp, and old/new values — no gaps under concurrent operations.
- **SC-008**: At least 95% of password-recovery attempts complete self-service (no human support) within 10 minutes of the request.
- **SC-009**: A domain-restricted organization rejects 100% of out-of-domain member invitations and acceptances.
- **SC-010**: An Auditor can locate the complete access history for any member (invite → role changes → revocation) in under 2 minutes, and possesses zero write capabilities (verified by exhaustive write-attempt tests).

## Clarifications

All ambiguities from the feature's clarify focus list were resolved autonomously (overnight autonomous mode) using the product blueprint, the constitution (Articles I, III, IV, VI, VII, VIII, IX, XIV), and the project's standing decisions. Each resolution is recorded here with rationale.

### Session 2026-06-11

- **C1 — Exact permission matrix per role**: Resolved by enumerating the full matrix in FR-017. Owner = Admin powers + billing + privileged-member management (only Owners grant/revoke Owner/Admin and manage Owner/Admin members); Admin = org configuration, non-privileged member management, invitations, logs; Host/Practitioner = own meetings/clients only; Assistant = assigned support, directory read; Participant/Client = own profile/meetings only; Auditor = org-wide read of configuration, membership, invitations, and events with zero writes. *Rationale*: constitution Article VI (least privilege, separation of duties) and the blueprint's explicit role descriptions; restricting Owner/Admin management to Owners prevents Admin privilege-escalation loops.
- **C2 — Multi-org membership semantics**: Single active organization per account at MVP; membership is modeled as a first-class account↔organization relationship (role + status) so multiple memberships can be enabled later without restructuring. Accepting an invite while belonging to another organization is refused with guidance to leave the current organization first. *Rationale*: project standing decision ("Single active org per account at MVP (model Membership for multi-org later)"); refusing with guidance avoids silent membership moves, which would be an audit hazard.
- **C3 — Guest attribution & de-duplication**: Guests get one meeting-scoped guest identity per meeting, keyed to the join authorization — reconnects within the validity window resolve to the same identity; different meetings produce separate guest identities with no cross-meeting correlation. Attribution fields: claimed display name, authorization used, scope, timestamps. *Rationale*: per-meeting identity gives organizations attributable logs (Article XIV) while cross-meeting correlation of account-less people would violate data minimization (Article IX) and exceed what the workflow needs; reconnect de-duplication keeps timelines readable.
- **C4 — MFA factors & recovery-code policy**: Time-based one-time codes from standard authenticator apps are the only MVP factor, mandatory for Owner/Admin and optional for others; 10 single-use recovery codes issued at enrollment, displayed exactly once, regenerable (regeneration invalidates all prior codes); Owner can reset anyone's MFA, Admin only non-privileged members'; the sole-Owner-locked-out case goes through an audited, out-of-band platform-operator recovery path. SMS/email one-time codes are deferred (V2 candidates). *Rationale*: feature-specific project standing decision (authenticator-app time-based codes, per the TOTP standard, with single-use recovery codes that are never retrievable after issuance); authenticator-app codes work offline and avoid SMS-interception risk; 10 codes is the prevailing industry norm.
- **C5 — Domain restriction semantics**: Restriction applies to organization *member* invitations and acceptances only — never to guests, whose admission is governed by meeting-level controls (features 002/003). Matching is case-insensitive and exact per listed domain; subdomains must be listed explicitly. Restrictions are re-validated at acceptance time, so pre-existing pending invites that became out-of-domain are refused. *Rationale*: blueprint frames the control as "only @firm.com addresses may be invited/auto-join" for staff; applying it to guests would break low-friction joining (Article III). Exact matching is the conservative, default-deny reading (constitution cross-cutting rule).
- **C6 — Password policy & lockout**: Minimum 12 / maximum 128 characters, screened against a known-compromised-password list, no composition rules, no forced rotation; 5 consecutive failures → 15-minute lockout with notification and audit; reset links single-use, 60-minute validity; password change/reset terminates other sessions and never bypasses MFA. *Rationale*: aligns with modern credential guidance (length + breach screening beat composition rules and rotation, which push users to weaker patterns); thresholds are industry-typical and testable.
- **C7 — DPDP lawful basis & data-principal rights (account holders vs. guests)**: Account-holders — lawful basis is recorded consent to platform terms at sign-up (versioned, timestamped per Article VIII); rights to access/export, correction, and erasure are self-service; erasure anonymizes profile data but audit-trail entries persist under a pseudonymous reference because they are the organization's compliance evidence (legal-obligation/legitimate-purpose basis, Article XIV). Guests — data is minimized to claimed display name + join metadata (FR-039); processing basis is service delivery requested by the organization; guests exercise rights through the organization that ran their meeting, since the platform cannot re-identify an account-less person on its own. *Rationale*: Articles IV, VIII, IX; retaining pseudonymized audit entries reconciles erasure rights with the tamper-evident-evidence mandate.
- **C8 — Invitation validity period** (not on the focus list, needed for testability): default 7 days, org-configurable 1–30 days; re-inviting supersedes the prior pending invite. *Rationale*: 7 days is the common SaaS default — long enough for weekly-cadence businesses, short enough to limit stale-credential risk (Article IX, shortest defensible retention).
- **C9 — Analyze-stage consistency remediation** (cross-artifact analysis, autonomous): (a) added the two guest rows to the FR-017 matrix (issue/revoke join authorizations — Owner/Admin/Host-own; view guest identities — Owner/Admin/Host-own/Auditor) so the matrix's default-deny rule cannot contradict the guest-identity story (US3, FR-034–FR-038) — plan/contracts already encoded exactly these grants; (b) fixed FR-005 with concrete session-expiry defaults (7 days idle / 30 days absolute) matching the plan; (c) aligned FR-014's parenthetical and US2 acceptance scenario 2 with the FR-017 self-service row (own profile/credentials/sessions/MFA); (d) noted in US1's independent test that MFA enrollment (FR-028) precedes inviting. *Rationale*: keeps the authoritative matrix complete (Article VI default-deny), makes FR-005 testable, and removes internal contradictions; no behavior changed relative to plan/contracts.

## Assumptions

- **Audit backbone sequencing**: the tamper-evident audit log storage is feature 009. This feature defines the events and fields and emits them through a single recording interface from day one, so events captured before 009 lands are preserved and migrate into the backbone without loss.
- **Email delivery exists**: invitation, verification, reset, and lockout notices require an email delivery capability; full notification orchestration is feature 016. This feature assumes a basic transactional email path is available and treats delivery failures as retryable without blocking the underlying record-keeping.
- **Meetings do not exist yet**: join authorizations and "own meetings" scoping are specified here as rules; their concrete surfaces arrive with features 002/003. Guest identity is testable against a placeholder meeting context.
- **SSO/SCIM forward-compatibility**: the six-role model and the membership concept are stable identifiers that an SSO/SCIM layer (V2) can map onto; nothing here assumes a password is the only possible credential forever.
- **Single deployment region**: all identity data resides in-region per the DPDP residency baseline (constitution Article IV); no cross-region identity replication is specified.
- **Verticals do not change the role model**: niche-aware UX (labels like "Practitioner" vs. "Instructor") may relabel roles per vertical, but the six underlying roles and the permission matrix are identical across verticals.
- **Platform-operator actions are out of band**: the audited support-recovery path for a fully locked-out sole Owner is an operational procedure of the platform operator, referenced here but specified under the admin console (feature 014).
- **Pricing/plan limits**: no member-count or feature limits per billing plan are enforced by this feature; plan gating is feature 015.
