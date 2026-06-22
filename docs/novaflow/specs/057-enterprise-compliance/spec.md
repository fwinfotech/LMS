# Feature Specification: Enterprise Identity & Compliance — SSO/SCIM, GDPR/DSAR, Retention & Legal Hold, Admin Console

**Feature Branch**: `057-enterprise-compliance`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Lens-D enterprise: SAML/OIDC SSO + SCIM 2.0 provisioning (groups→group-nodes, membership→edges, deprovision→edge tombstone; resolvePrincipal is the swap point); GDPR/DSAR subject-access export + crypto-shred erasure (subject data is a bounded subgraph; append-only triggers mean you CANNOT erase naively); retention + legal hold (hold = veto-edge the sweeper refuses to delete); an Admin Console (members/roles/sessions/audit-verify + the effective-permission preview from epic 056 — the unbuilt roadmap-019 deliverable)."

## User Scenarios & Testing *(mandatory)*

<!--
  Lens-D enterprise & trust. This epic turns NovaFlow into something an enterprise can buy: identity
  federated to the customer's IdP (SAML/OIDC), automated lifecycle (SCIM 2.0 — joiners/movers/leavers),
  the regulator-facing GDPR/DSAR obligations (subject-access export + right-to-erasure that coexists with
  the append-only audit via crypto-shred, never by deleting history), data-lifecycle governance (retention
  sweeper + legal hold that vetoes deletion), and a single Admin Console that surfaces members/roles/
  sessions/audit-verify plus the effective-permission preview built in epic 056.

  Hard dependencies:
  - Epic 041 (Identity & Access): the server already resolves a real `Principal` via the single
    `resolvePrincipal` seam (apps/sync-server/src/context.ts) from a session or API key, and loads role
    from `workspace_members`. SSO/SCIM in this epic plug into THAT seam — they do not re-implement auth.
  - Epic 042 (Audit Ledger): the hash-chained append-only `audit_log` is wired into every mutation and
    has append-only DB triggers. Erasure here must keep that chain verifiable (crypto-shred, not DELETE);
    audit-verify is surfaced in the Admin Console.
  - Epic 056 (Fine-grained RBAC): the effective-permission preview/explain engine exists; the Admin
    Console embeds it. Group grants (team node + membership edges) are reused as the SCIM provisioning
    target.

  Each user story is an independently shippable, independently testable slice.
-->

### User Story 1 - Sign in through the company identity provider (SSO) (Priority: P1)

As an employee of a customer organisation, I sign in to NovaFlow by being redirected to my company's
identity provider (Okta / Entra ID / Google Workspace via SAML or OIDC), authenticate there once, and am
returned to NovaFlow already signed in — without ever setting or knowing a NovaFlow-specific password. The
NovaFlow server trusts the IdP assertion, maps it to my account and workspace membership, and from then on
every request is attributed to me exactly as a password session would be.

**Why this priority**: SSO is the table-stakes enterprise gate — no enterprise buys without it, and it is
the deliberate `resolvePrincipal` swap point already designed in epic 041. It is independently valuable:
once an org can federate login, the rest of the lifecycle (SCIM) and governance (DSAR/retention) build on
the same identity binding. It must not weaken the existing password path, which remains for self-serve and
break-glass admin access.

**Independent Test**: Configure a workspace with a SAML (and separately an OIDC) IdP connection using a
mock/test IdP. Initiate sign-in, complete authentication at the IdP, and confirm the user lands
authenticated with a real `Principal` resolved through the same seam as a password session, attributed to
the correct account and workspace with the membership-stored role. Confirm a forged/replayed/expired
assertion is rejected with a machine-readable auth error and no session.

**Acceptance Scenarios**:

1. **Given** a workspace with a configured SAML IdP connection and a user whose IdP identity maps to an
   account that is a member of the workspace, **When** the user completes IdP authentication, **Then** the
   server establishes an authenticated session and resolves the principal's role from `workspace_members`
   (never from the assertion's claims directly).
2. **Given** a workspace with a configured OIDC IdP connection, **When** the user completes the OIDC
   authorization-code flow, **Then** the server validates the ID token (issuer, audience, signature,
   nonce, expiry) and signs the user in through the same `resolvePrincipal` seam.
3. **Given** an IdP assertion whose signature is invalid, whose audience/issuer does not match the
   configured connection, or which is expired/replayed (same assertion id seen twice), **When** it reaches
   the server, **Then** sign-in is refused with a machine-readable auth error and no session is created.
4. **Given** an IdP identity that maps to an account with no membership in the target workspace, **When**
   the user authenticates, **Then** sign-in is refused (an IdP login cannot create access where SCIM/admin
   has granted none) unless just-in-time provisioning is explicitly enabled for that connection.
5. **Given** an SSO-authenticated session, **When** the user makes any `/v1` request, **Then** it is
   attributed identically to a password session — downstream routes, RBAC (056), and audit (042) cannot
   tell which credential mechanism resolved the principal.
6. **Given** a workspace that requires SSO ("SSO-enforced"), **When** a member attempts password sign-in,
   **Then** it is refused and they are directed to the IdP — except for a designated break-glass owner
   account, which retains password access so the workspace is never locked out.

---

### User Story 2 - Automated provisioning & deprovisioning via SCIM 2.0 (Priority: P1)

As an IT administrator, I connect my IdP's SCIM 2.0 client to NovaFlow so that creating, updating, or
deactivating a user in my IdP, and assigning users to groups, automatically reflects in NovaFlow:
joiners become members, group assignments become team/group nodes with membership edges, role/attribute
changes propagate, and leavers are deprovisioned — their membership edge tombstoned so they lose all
access immediately — all without anyone touching NovaFlow's UI.

**Why this priority**: SCIM is the other half of enterprise identity (the lifecycle); without it, SSO
still requires manual member management and orphaned access lingers when employees leave — a direct
security and compliance liability. It depends only on the existing membership/team model (041/056) and the
SCIM standard, so it is independently shippable. Deprovisioning maps to an edge tombstone, reusing the
graph's existing relationship model.

**Independent Test**: Drive the SCIM endpoints with a SCIM client (or the standard SCIM compliance test
vectors): POST a User (a membership appears), POST/PATCH a Group and add members (a group/team node with
membership edges appears), PATCH a User to `active:false` (the membership edge is tombstoned and the user
can no longer resolve a principal), and DELETE/deactivate a Group (its membership edges tombstone). Confirm
every SCIM write is scoped to exactly one workspace, authenticated by a SCIM bearer token distinct from a
user session, and idempotent under retry.

**Acceptance Scenarios**:

1. **Given** a configured SCIM connection for workspace A, **When** the IdP POSTs a SCIM User resource,
   **Then** the system creates (or links to an existing) account and a `workspace_members` membership in A
   with the mapped role, and returns a SCIM-conformant response with a stable `id`.
2. **Given** a SCIM User exists, **When** the IdP PATCHes the user to `active: false` (deactivation/leaver),
   **Then** the user's membership edge is tombstoned (soft-deleted, not hard-deleted), all their sessions
   are revoked, and they can no longer resolve a principal for workspace A — while audit history of their
   past actions remains intact.
3. **Given** the IdP POSTs a SCIM Group, **When** processed, **Then** a group/team node is created in
   workspace A; **And When** members are added to the group via PATCH, **Then** membership edges are created
   from each member to the group node so epic-056 group grants apply to them.
4. **Given** a member is removed from a SCIM Group, **When** processed, **Then** the corresponding
   membership edge is tombstoned and the user loses any access inherited through that group on the next
   authorization decision (056 revocation-by-edge-removal).
5. **Given** any SCIM request, **When** it carries a missing/invalid/revoked SCIM bearer token, **Then** it
   is rejected per SCIM error conventions and resolves no provisioning authority.
6. **Given** the IdP retries a SCIM create that already succeeded (same external/natural key), **When**
   reprocessed, **Then** exactly one membership/node/edge exists (idempotent provisioning), not a duplicate.
7. **Given** a SCIM request targeting resources in workspace B using workspace A's SCIM token, **When**
   processed, **Then** it cannot read or mutate workspace B (Art. II isolation) and is refused.
8. **Given** a deprovisioned (tombstoned) user is later re-added in the IdP, **When** a SCIM User
   `active:true` (or re-add) arrives, **Then** access is restored by reactivating/re-creating the membership
   edge rather than orphaning a second account.

---

### User Story 3 - Subject-access export (DSAR right of access) (Priority: P2)

As a data-protection officer responding to a data subject's access request, I trigger a subject-access
export for a specific person and receive a complete, machine-readable package of all personal data the
workspace holds about that subject — the bounded subgraph of their nodes, the edges connecting them, their
authored content, their audit footprint, and their membership/identity records — so the organisation can
fulfil its GDPR Article 15 obligation within the statutory deadline.

**Why this priority**: Right-of-access is a legal obligation with hard deadlines and is the read-side of
the privacy story; it is lower risk than erasure (it does not mutate) so it ships before crypto-shred. It
depends on a defined "subject subgraph" boundary which erasure (Story 4) reuses, so building it first
de-risks Story 4.

**Independent Test**: Seed a subject (person) with nodes they created, edges to/from them, comments/doc
content they authored, audit entries naming them, and a membership. Trigger the export and confirm the
package contains exactly that subject's bounded personal-data subgraph (and nothing belonging to other
subjects beyond unavoidable references), is delivered in a documented machine-readable format, and the
export action is itself audited.

**Acceptance Scenarios**:

1. **Given** a subject S in workspace A, **When** an authorized officer requests a subject-access export
   for S, **Then** the system assembles and returns S's bounded personal-data subgraph: their person node
   and attributes, nodes they created, edges incident to them, content they authored, audit entries where
   S is actor or target, and their membership/identity (SSO/SCIM linkage) records.
2. **Given** the export package, **When** inspected, **Then** it is in a documented, machine-readable
   structured format (e.g. JSON) with a manifest enumerating what categories were included and the
   export's scope boundary.
3. **Given** the subject subgraph references another person's data (e.g. a comment thread), **When**
   exported, **Then** only S's own contributions and the minimal connecting references are included; other
   subjects' personal content is not disclosed (data-minimisation).
4. **Given** an export request for a subject in another workspace, **When** received, **Then** it is
   refused — DSAR scope is strictly per-workspace (Art. II).
5. **Given** an export is generated, **When** it completes, **Then** the action (who requested, which
   subject, when, scope) is recorded in the append-only audit log without itself leaking the exported PII
   into the audit payload.
6. **Given** a caller without data-protection/admin authority, **When** they request an export, **Then**
   it is denied with a machine-readable authorization error, never a 500.

---

### User Story 4 - Right-to-erasure via crypto-shred / pseudonymisation (Priority: P2)

As a data-protection officer fulfilling a right-to-erasure (GDPR Article 17) request, I trigger erasure of
a subject's personal data and the system renders that data permanently unreadable — by destroying the
subject's encryption key (crypto-shred) and pseudonymising any in-the-clear references — while the
append-only audit chain stays intact and verifiable, because NovaFlow legally cannot and must not delete
history rows.

**Why this priority**: Erasure is the highest-risk compliance capability — it is irreversible, it collides
directly with the append-only invariant (Art. V), and getting it wrong either breaks the audit chain or
fails to actually erase. It depends on the subject-subgraph boundary from Story 3 and the crypto-shred
mechanism, so it follows access. It is the constitutional Art. VIII requirement: "Erasure coexists with the
append-only audit via crypto-shred / pseudonymize, never by deleting history."

**Independent Test**: Seed a subject with encrypted personal content, audit entries, and identity records.
Trigger erasure, then confirm: the subject's personal content is no longer readable anywhere (the key is
destroyed / fields are pseudonymised), the subject's name no longer appears in feeds or exports, the audit
chain still verifies `ok: true` (no rows deleted, hashes intact), and a re-run subject-access export
returns only the pseudonymised tombstone. Confirm zero append-only rows were UPDATEd or DELETEd in a way
the DB triggers would (and do) reject.

**Acceptance Scenarios**:

1. **Given** a subject S with personal data encrypted under a per-subject key, **When** erasure is
   executed, **Then** the per-subject key is destroyed (crypto-shred) so S's encrypted content becomes
   permanently unrecoverable, and any plaintext PII references to S are pseudonymised to a stable opaque
   token.
2. **Given** the append-only `audit_log`, **When** erasure runs, **Then** no audit row is deleted or
   destructively updated; payloads that named S are replaced via the sanctioned pseudonymisation path that
   preserves the hash chain, and verification still returns `ok: true` (Art. V + Art. VIII coexistence).
3. **Given** erasure has completed for S, **When** the activity feed (042) or any export is rendered,
   **Then** S appears only as a stable pseudonym/placeholder, with no recoverable personal data.
4. **Given** S is under an active legal hold (Story 5/6), **When** erasure is requested, **Then** erasure
   is refused (or queued pending release) — the legal hold vetoes destruction, and the conflict is surfaced
   with a machine-readable reason.
5. **Given** an erasure request, **When** it completes, **Then** the erasure event itself is recorded in
   the audit log (the fact of erasure, scope, requester, time) without re-introducing the erased PII.
6. **Given** an attempt to erase a subject in another workspace, **When** received, **Then** it is refused
   (per-workspace scope, Art. II).
7. **Given** erasure is irreversible, **When** it is requested, **Then** the system requires an explicit
   confirmation step distinguishing it from a recoverable action, and a caller without erasure authority is
   denied with a machine-readable error.

---

### User Story 5 - Retention policies that automatically sweep stale data (Priority: P3)

As a workspace administrator with a data-minimisation obligation, I define retention rules — expressed as a
query-scoped condition plus an age threshold (e.g. "completed tasks older than 2 years", "comments in
archived projects older than 1 year") — and a background sweeper periodically identifies and removes (soft-
deletes / tombstones) the matching data, so the workspace does not accumulate personal data beyond its
lawful retention period.

**Why this priority**: Retention is governance automation that becomes valuable once identity and erasure
exist; it is lower urgency than the legal obligations above and depends on the same tombstone mechanism.
It is independently demonstrable: define a rule, run the sweeper, see matching data swept and non-matching
data untouched.

**Independent Test**: Define a retention rule scoped by a NovaQL-style query with an age threshold over a
seeded dataset containing both matching (old) and non-matching (recent / out-of-scope) nodes. Run the
sweeper and confirm exactly the matching, non-held data is tombstoned, non-matching data is untouched, the
sweep is recorded in audit, and re-running is idempotent (no double effect).

**Acceptance Scenarios**:

1. **Given** an admin defines a retention rule (scope query + age threshold + action=tombstone), **When**
   the sweeper runs, **Then** every node/edge matching the scope and older than the threshold (and not under
   legal hold) is tombstoned, and nothing outside the scope is affected.
2. **Given** a retention rule, **When** the sweeper runs on data that has already been swept, **Then** the
   run is idempotent — already-tombstoned items are not re-processed and no duplicate effect occurs.
3. **Given** a sweep removes data, **When** it completes, **Then** the sweep (rule id, count, timestamp) is
   recorded in the append-only audit log, and removal respects the append-only invariant (tombstone/soft-
   delete and key-shred for PII, never a destructive history delete).
4. **Given** a retention rule scoped by a query, **When** it executes, **Then** the scope query is
   evaluated only within the rule's own workspace and never matches data in another workspace (Art. II).
5. **Given** a malformed retention rule (invalid scope query or threshold), **When** submitted, **Then** it
   is rejected at definition time with a precise machine-readable error (line/col for the query), never a
   500 and never a silently-broken rule that the sweeper later acts on.
6. **Given** the sweeper is mid-run when an item it would remove is placed under legal hold, **When** it
   reaches that item, **Then** it skips it (the hold veto is checked at sweep time, not only at rule
   definition).

---

### User Story 6 - Legal hold that vetoes deletion (Priority: P3)

As a legal/compliance officer responding to litigation or an investigation, I place a legal hold over a set
of data (a subject, a project, or a query-scoped collection), and from then on no retention sweep and no
erasure request can remove that data until I release the hold — the hold acts as a veto edge the sweeper and
the eraser refuse to cross — so the organisation cannot inadvertently spoliate evidence.

**Why this priority**: Legal hold is the safety counterpart to retention and erasure; it only matters once
those deletion paths exist, so it ships alongside/after them. It is a small, high-leverage surface modeled
as a veto edge, reusing the graph relationship model.

**Independent Test**: Place a legal hold over a set of nodes, then (a) run a retention sweep that would
otherwise remove them and confirm they survive, (b) attempt an erasure that would otherwise destroy them and
confirm it is refused/deferred, then (c) release the hold and confirm the data again becomes eligible for
sweep/erasure. Confirm placing and releasing a hold are both audited and authorization-gated.

**Acceptance Scenarios**:

1. **Given** a set of nodes, **When** a compliance officer places a legal hold over them, **Then** a hold
   (veto) edge is recorded linking the hold to each held node/subgraph, and the action is audited.
2. **Given** held data, **When** a retention sweep would otherwise tombstone it, **Then** the sweeper
   detects the hold edge and refuses to remove the held data, leaving it intact.
3. **Given** a subject under legal hold, **When** an erasure request targets them, **Then** erasure is
   refused or queued pending release, with a machine-readable reason citing the hold (consistent with US4
   scenario 4).
4. **Given** an active legal hold, **When** the officer releases it, **Then** the veto edge is removed
   (tombstoned), the release is audited, and the previously-held data becomes eligible for sweep/erasure on
   the next run.
5. **Given** a caller without legal-hold authority, **When** they attempt to place or release a hold,
   **Then** the request is denied with a machine-readable authorization error, never a 500.
6. **Given** a legal hold scoped by query, **When** new data later matches that scope, **Then** the hold
   covers the newly-matching data too (the veto is evaluated against the hold's scope, not a frozen list),
   and that data is likewise protected from sweep/erasure.

---

### User Story 7 - Admin Console (members, roles, sessions, audit-verify, effective-permission preview) (Priority: P2)

As a workspace administrator, I have a single Admin Console where I manage members and their roles, review
and revoke active sessions and SSO/SCIM connections, run and view audit-chain verification, and use the
effective-permission preview to ask "what can this person do on this resource, and why?" — so I can operate
the workspace's security and compliance posture from one place instead of disparate tools.

**Why this priority**: The Admin Console is the operator surface that makes every other capability in this
epic (and 041/042/056) usable; it is the explicit unbuilt roadmap-019 deliverable. It is P2 because the
underlying APIs (member mgmt 041, audit-verify 042, effective-permission preview 056, SSO/SCIM config from
this epic) must exist first, but it is independently shippable and demonstrable as a console over them.

**Independent Test**: As an org_admin, open the Admin Console and confirm each panel works against the real
backend: list/role-change/remove members; list active sessions and revoke one (the revoked session is
rejected on its next request); view SSO/SCIM connection status; trigger audit-chain verification and see
`ok`/`brokenAt`; run the effective-permission preview for a (principal, resource) pair and see the level
plus the human-readable explanation from epic 056. Confirm a non-admin is denied access to the console's
privileged actions.

**Acceptance Scenarios**:

1. **Given** an org_admin, **When** they open the Admin Console members panel, **Then** they can list,
   change roles for, remove, and invite members (reusing epic 041 routes), with affordances gated by the
   server-resolved role and never blank-screening on error.
2. **Given** active sessions exist for members, **When** the admin views the sessions panel and revokes a
   session, **Then** that session is invalidated server-side and its next request is rejected `401`.
3. **Given** the workspace has SSO and/or SCIM connections, **When** the admin views the identity panel,
   **Then** it shows each connection's status (configured/enabled, last SCIM sync, SSO enforcement) and
   lets an authorized admin enable/disable or rotate the SCIM token.
4. **Given** an admin opens the trust/verify panel, **When** they trigger audit verification, **Then** the
   console shows the chain head-hash, entry count, and `{ ok: true }` or `{ ok: false, brokenAt }` (reusing
   epic 042).
5. **Given** the effective-permission preview panel, **When** the admin enters a principal and a resource,
   **Then** the console shows the computed effective level and the explanation citing the grant/ownership/
   role path (reusing epic 056's explain API), and preview matches enforcement.
6. **Given** a non-admin member, **When** they attempt to open the Admin Console or invoke any of its
   privileged actions, **Then** every privileged action is denied with a machine-readable error (the UI
   shows affordances per role and the server enforces).
7. **Given** any Admin Console panel, **When** a backend call fails or returns `401`, **Then** the panel
   renders an error banner/boundary (never a blank screen) and a `401` triggers exactly one refresh+retry,
   never a loop (Art. IX).

---

### Edge Cases

- **SSO ↔ password coexistence**: an account may have both a password and one or more federated identities;
  signing in via either resolves the same account. SSO-enforced workspaces still keep a designated
  break-glass owner with password access so a misconfigured IdP cannot lock everyone out.
- **IdP identity not yet a member**: an SSO assertion for someone with no membership is refused unless
  just-in-time provisioning is explicitly enabled; JIT provisioning, when on, creates a membership with a
  configured default role and is audited.
- **Replayed / expired / wrong-audience assertion**: rejected with a machine-readable auth error, no
  session; replay detection keys on the assertion/token id.
- **SCIM partial PATCH & unknown attributes**: a SCIM PATCH with a partial path set updates only those
  attributes; unrecognised attributes are ignored per SCIM, never a 500.
- **SCIM deprovision then re-provision**: re-activating a previously tombstoned user reuses the same
  account (no orphaned duplicate); the tombstoned membership edge is reactivated rather than a second
  membership created.
- **Group node collisions**: a SCIM Group whose displayName collides with an existing manual team is
  matched by stable external id, not by name, so manual and provisioned groups do not clobber each other.
- **DSAR for a subject who is also an actor in many audit entries**: the export includes audit entries
  naming the subject; erasure pseudonymises those entries' PII without breaking the chain (the activity
  feed shows a placeholder actor — consistent with epic 042 FR-023).
- **Erasure under legal hold**: refused or queued; the legal hold wins. When the hold is released, the
  queued erasure becomes executable again (and must be explicitly re-confirmed, since it is irreversible).
- **Double erasure**: erasing an already-erased subject is a no-op success (idempotent) and does not
  re-walk or error.
- **Retention rule that would match held data**: the sweeper checks the hold veto at sweep time, so newly-
  placed holds protect data even from an in-flight sweep.
- **Retention scope query error**: rejected at definition time with line/col, never stored as a broken rule
  the sweeper later acts on.
- **Crypto-shred where some PII was stored in the clear (legacy)**: erasure both destroys the per-subject
  key AND pseudonymises any plaintext references, so destroying the key alone is never assumed sufficient.
- **Cross-workspace everything**: SSO connection, SCIM token, DSAR export, erasure, retention rule, and
  legal hold are each strictly scoped to one workspace; none can read or affect another (Art. II).
- **Session revocation vs. SSO**: revoking a session in the Admin Console ends it immediately even if the
  IdP session is still live; the next NovaFlow request requires re-authentication.
- **SCIM/SSO config change mid-flight**: disabling a connection does not retroactively delete already-
  provisioned memberships; it stops future provisioning and (optionally) deprovisions per policy.

## Requirements *(mandatory)*

### Functional Requirements

#### SSO — SAML / OIDC (resolvePrincipal swap point)

- **FR-001**: The system MUST allow a workspace administrator to configure one or more SSO connections of
  type SAML 2.0 and/or OIDC, capturing the connection metadata (issuer/IdP entity id, endpoints,
  signing certificate / JWKS, audience/client id) needed to validate assertions.
- **FR-002**: The system MUST authenticate a user by validating an IdP assertion (SAML response or OIDC ID
  token) — verifying signature, issuer, audience, expiry, and (OIDC) nonce / (SAML) assertion-id replay —
  and MUST refuse any assertion failing validation with a machine-readable auth error and no session.
- **FR-003**: The system MUST resolve an SSO-authenticated request through the existing single
  `resolvePrincipal` seam (`apps/sync-server/src/context.ts`), producing a `Principal { accountId,
  workspaceId, role }` indistinguishable downstream from a password- or API-key-resolved principal; SSO
  MUST NOT introduce a parallel auth path in routes (Art. X).
- **FR-004**: The system MUST determine the SSO-authenticated principal's role from `workspace_members`
  (the role matrix), never from IdP-supplied role claims directly; claims MAY be mapped into membership by
  SCIM/JIT provisioning, but the resolved role is always the membership-stored role (Art. III).
- **FR-005**: The system MUST refuse SSO sign-in for an IdP identity that maps to no workspace membership,
  unless just-in-time provisioning is explicitly enabled for that connection (in which case it creates a
  membership with the connection's configured default role and audits it).
- **FR-006**: The system MUST support marking a workspace "SSO-enforced", refusing password sign-in for its
  members while always preserving password access for at least one designated break-glass owner account so
  the workspace cannot be locked out.
- **FR-007**: The system MUST keep the existing password credential path (epic 041) fully functional
  alongside SSO; enabling SSO MUST NOT remove or weaken password authentication for non-enforced workspaces.

#### SCIM 2.0 provisioning (groups→nodes, membership→edges, deprovision→tombstone)

- **FR-008**: The system MUST expose SCIM 2.0 provisioning endpoints (Users and Groups resources, with
  create/read/update/patch/deactivate semantics) conforming to the SCIM 2.0 schema and error conventions.
- **FR-009**: The system MUST authenticate SCIM requests with a per-connection SCIM bearer token that is
  distinct from a user session and from a logged-in principal, and MUST scope every SCIM operation to that
  token's single workspace (Art. II); a missing/invalid/revoked SCIM token MUST be rejected.
- **FR-010**: On a SCIM User create, the system MUST create or link an account and a `workspace_members`
  membership in the token's workspace with the mapped role, returning a SCIM-conformant resource with a
  stable `id`.
- **FR-011**: On a SCIM Group create, the system MUST represent the group as a group/team node in the
  workspace; on adding/removing group members, the system MUST create/tombstone membership edges between
  member nodes and the group node so epic-056 group grants apply (groups→group-nodes, membership→edges).
- **FR-012**: On a SCIM User deactivation (`active:false`) or removal, the system MUST deprovision by
  tombstoning the user's membership edge (soft-delete, not hard-delete), revoke that user's active sessions,
  and ensure they can no longer resolve a principal — while leaving their audit history intact.
- **FR-013**: SCIM provisioning writes MUST be idempotent under retry keyed on the IdP-supplied
  external/natural id (Art. VI), so a retried create yields exactly one account/membership/group node/edge,
  never a duplicate.
- **FR-014**: Re-activating a previously deprovisioned (tombstoned) user via SCIM MUST reactivate or
  re-create the membership edge against the same account rather than orphaning a duplicate account.
- **FR-015**: Every SCIM provisioning event (user create/update/deactivate, group create/update/delete,
  membership add/remove) MUST be recorded in the append-only audit log (Art. V) with the resolved SCIM
  connection as actor.

#### GDPR / DSAR — subject-access export

- **FR-016**: The system MUST define the "subject subgraph" as the bounded set of personal data for one
  subject within one workspace: the subject's person node and attributes, nodes they created, edges
  incident to them, content they authored, audit entries where they are actor or target, and their
  membership / SSO-SCIM identity linkage.
- **FR-017**: The system MUST let an authorized officer trigger a subject-access export for a named subject
  and MUST produce a complete, machine-readable structured package (e.g. JSON) of that subject's subgraph,
  with a manifest enumerating included categories and the scope boundary.
- **FR-018**: The subject-access export MUST apply data-minimisation: where the subject's data references
  other subjects' personal data, only the subject's own contributions and the minimal connecting references
  are included; other subjects' personal content is not disclosed.
- **FR-019**: The export MUST be strictly per-workspace (Art. II) — an export request for a subject in
  another workspace is refused — and MUST be restricted to data-protection/admin authority, denying others
  with a machine-readable error (never a 500).
- **FR-020**: The export action MUST be recorded in the append-only audit log (who, which subject, when,
  scope) without the audit payload itself leaking the exported personal data.

#### GDPR — right-to-erasure (crypto-shred / pseudonymise; coexist with append-only)

- **FR-021**: The system MUST execute right-to-erasure over the subject subgraph by crypto-shredding the
  subject's encryption key (rendering encrypted personal content permanently unrecoverable) AND
  pseudonymising any plaintext PII references to a stable opaque token — never by deleting `crdt_ops` or
  `audit_log` history (Art. V + Art. VIII).
- **FR-022**: Erasure MUST keep the append-only audit hash chain verifiable: no audit row is deleted or
  destructively updated; payloads naming the subject are sanitised via the pseudonymisation path that
  preserves hashes, such that verification still returns `ok: true` after erasure.
- **FR-023**: After erasure, the subject MUST appear only as a stable pseudonym/placeholder in feeds,
  exports, and any other surface, with no recoverable personal data anywhere readable.
- **FR-024**: Erasure MUST be refused (or queued pending release) when the subject is under an active legal
  hold, returning a machine-readable reason citing the hold.
- **FR-025**: The erasure event itself MUST be recorded in the audit log (fact, scope, requester, time)
  without re-introducing the erased PII, and erasing an already-erased subject MUST be an idempotent no-op
  success.
- **FR-026**: Erasure MUST be strictly per-workspace (Art. II), MUST require an explicit confirmation step
  distinguishing it from a recoverable action, and MUST be restricted to erasure authority — denying others
  with a machine-readable error (never a 500).

#### Retention policies & sweeper

- **FR-027**: The system MUST let an administrator define retention rules, each expressed as a
  query-scoped condition (a NovaQL-style scope) plus an age threshold and a removal action (tombstone),
  validated at definition time with precise line/col errors on a bad scope query (never a 500, never a
  silently-broken rule).
- **FR-028**: The system MUST run a background retention sweeper that identifies data matching a rule's
  scope and older than its threshold, and removes it by tombstone/soft-delete (and key-shred for PII),
  never by destructive history deletion (Art. V).
- **FR-029**: The sweeper MUST be idempotent (already-tombstoned items are not re-processed, no double
  effect) and MUST evaluate each rule's scope only within the rule's own workspace (Art. II).
- **FR-030**: The sweeper MUST NOT remove any item that is under an active legal hold, checking the hold
  veto at sweep time (so holds placed after rule definition still protect data).
- **FR-031**: Each sweep MUST be recorded in the append-only audit log (rule id, affected count, time).

#### Legal hold (veto edge)

- **FR-032**: The system MUST let an authorized legal/compliance officer place a legal hold over a target
  scope (a subject, a node/subgraph, or a query-scoped collection), recording the hold as a veto edge
  linking the hold to each covered node, and MUST audit the placement.
- **FR-033**: An active legal hold MUST veto deletion: the retention sweeper and the erasure path MUST
  refuse to remove or destroy any data the hold covers, until the hold is released.
- **FR-034**: A legal hold scoped by query MUST cover data that later matches its scope (the veto is
  evaluated against the hold's scope, not a frozen snapshot list).
- **FR-035**: The system MUST let an authorized officer release a hold (tombstoning the veto edge), audit
  the release, and thereby make the previously-held data eligible for sweep/erasure on the next run.
- **FR-036**: Placing and releasing a legal hold MUST be restricted to legal-hold authority, denying others
  with a machine-readable error (never a 500), and MUST be strictly per-workspace (Art. II).

#### Admin Console

- **FR-037**: The system MUST provide an Admin Console UI consolidating: member & role management (reusing
  epic 041 routes), active-session listing & revocation, SSO/SCIM connection status & management, audit-
  chain verification (reusing epic 042), and the effective-permission preview/explain (reusing epic 056).
- **FR-038**: The Admin Console MUST let an admin list active sessions and revoke a session such that the
  revoked session is rejected `401` on its next request.
- **FR-039**: The Admin Console identity panel MUST show each SSO/SCIM connection's status (configured/
  enabled, SSO enforcement, last SCIM sync) and let an authorized admin enable/disable a connection and
  rotate a SCIM token.
- **FR-040**: The Admin Console MUST embed the effective-permission preview: given a principal and a
  resource it shows the computed effective level and the human-readable explanation (epic 056), and the
  shown result MUST match enforcement.
- **FR-041**: Every privileged Admin Console action MUST be enforced server-side by role (client
  affordances are advisory only — Art. III); a non-admin MUST be denied with a machine-readable error.
- **FR-042**: Every Admin Console panel MUST render an error banner/boundary on failure (never blank-
  screen) and a `401` MUST trigger exactly one refresh+retry, never a loop (Art. IX).

#### Cross-cutting

- **FR-043**: All new routes (SSO callbacks, SCIM, DSAR, retention, legal hold, admin) MUST use the
  `{ data, meta }` envelope, machine-readable error codes, `/v1` versioning (SCIM endpoints follow SCIM
  conventions within `/v1`), and MUST never return `500` for well-formed-but-rejected or bad input
  (Art. IX). SCIM responses follow SCIM's own error schema.
- **FR-044**: All unsafe writes introduced here (SCIM provisioning, hold placement/release, erasure
  trigger, retention rule creation) MUST honor an `Idempotency-Key` / natural key so a retry produces
  exactly one effect (Art. VI).
- **FR-045**: All persisted state introduced here (SSO connection config, SCIM tokens, retention rules,
  legal holds, DSAR/erasure job records, per-subject encryption keys) MUST be durable (persisted, not
  in-memory) and carry `workspace_id` (Art. II; Security Requirements — "durable state is durable").
- **FR-046**: Secrets introduced here (SCIM bearer tokens, IdP client secrets, per-subject encryption
  keys) MUST be stored in non-reversible or encrypted-at-rest form as appropriate, never returned in
  plaintext after creation (SCIM token shown once, like an API key in epic 041).

### Key Entities *(graph model)*

- **SSO connection** (workspace-scoped config record): a configured SAML/OIDC federation for a workspace.
  Attributes: type (`saml`|`oidc`), IdP issuer/entity id, endpoints, signing certificate / JWKS, audience/
  client id (+ encrypted client secret for OIDC), JIT-provisioning flag + default role, SSO-enforced flag,
  status. Carries `workspace_id`. Consumed by the `resolvePrincipal` seam.
- **Federated identity link** (account ↔ IdP subject): a binding from an `accounts` row to an IdP subject
  (issuer + subject id) so an assertion resolves to the right account. An account may have a password
  credential AND one or more federated identities.
- **SCIM connection / token** (workspace-scoped): the per-connection SCIM bearer token (stored non-
  reversibly) and provisioning settings (role mapping, default role). The actor recorded for SCIM-driven
  audit entries. Carries `workspace_id`.
- **Group / team node** (existing node type, reused): the SCIM Group's NovaFlow representation; members are
  linked by **membership edges** so epic-056 group grants apply. Deprovision = tombstone the membership
  edge.
- **Membership** (`workspace_members` row + membership edge, existing): the `(workspace_id, account_id) →
  role` fact for SCIM joiners; group membership edges for SCIM groups. Deprovision tombstones the edge.
- **Subject subgraph** (computed, not stored): the bounded set of personal data for one subject in one
  workspace — person node, authored nodes, incident edges, authored content, audit entries naming them,
  identity linkage. The unit of both DSAR export and erasure.
- **DSAR export package** (generated artifact / job record): the machine-readable export of a subject
  subgraph plus a manifest of included categories and scope; the job record (requester, subject, time,
  scope, status) is durable and audited.
- **Per-subject encryption key** (key-management record): the key under which a subject's encrypted
  personal content is stored; crypto-shred = destroying this key. Stored encrypted-at-rest, never returned.
- **Erasure record** (durable job record): the fact, scope, requester, time, and outcome of an erasure;
  drives idempotency and is audited (without re-introducing PII).
- **Retention rule** (workspace-scoped durable record): scope query (NovaQL) + age threshold + action
  (tombstone) + status; validated at definition time; consumed by the sweeper.
- **Legal hold** (workspace-scoped) + **veto edge** (new edge type): the hold record (scope, reason,
  placed-by, placed-at, status) and the veto edge(s) linking the hold to each covered node/subgraph. The
  sweeper and eraser refuse to cross a veto edge. Release = tombstone the veto edge(s).
- **Session** (existing, epic 041): listed and revocable from the Admin Console; revocation invalidates it
  server-side immediately.
- **Principal** (existing, epic 041): `{ accountId, workspaceId, role }` resolved via the single
  `resolvePrincipal` seam — now additionally resolvable from an SSO assertion. The swap point this epic
  plugs into.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can complete SSO sign-in (SAML and OIDC) end-to-end against a test IdP and be
  attributed a real `Principal` resolved through the same seam as a password session in 100% of valid
  cases; 100% of forged/expired/replayed/wrong-audience assertions are rejected with no session created.
- **SC-002**: 100% of SSO-resolved principals draw their role from `workspace_members`, not from IdP
  claims — verified by an invariant test that an IdP role claim cannot elevate the resolved role.
- **SC-003**: A SCIM `active:false` deactivation deprovisions the user (membership edge tombstoned, sessions
  revoked) such that the user resolves no principal on their very next request in 100% of cases, while
  100% of their pre-existing audit entries remain present and the chain still verifies.
- **SC-004**: SCIM provisioning is idempotent: replaying the same create (same external id) yields exactly
  one account/membership/group node/edge (0 duplicates) in 100% of retry cases.
- **SC-005**: No SCIM token, SSO config, DSAR export, erasure, retention rule, or legal hold scoped to
  workspace A can read or mutate workspace B — 0 cross-workspace successes across the adversarial pass
  (Art. II invariant).
- **SC-006**: A subject-access export contains 100% of the subject's bounded personal-data subgraph and 0
  personal content belonging to other subjects beyond the minimal connecting references (verified against a
  seeded fixture with a known expected set).
- **SC-007**: After right-to-erasure, the subject's personal data is unreadable in 100% of read paths
  (export, feed, node/content reads) AND the append-only audit chain still verifies `ok: true` with 0 rows
  deleted — proven by the named erasure invariant test.
- **SC-008**: An attempt to UPDATE or DELETE an append-only history row as part of erasure is rejected by
  the DB triggers in 100% of cases (erasure never relies on destructive history mutation).
- **SC-009**: The retention sweeper tombstones exactly the in-scope, over-threshold, non-held data and 0
  out-of-scope / under-threshold / held items, and re-running it produces 0 additional effect (idempotent),
  across a seeded mixed dataset.
- **SC-010**: 100% of erasure and retention-sweep attempts against legal-held data are vetoed (0 held items
  removed) while the hold is active, and 100% become eligible again after release — proven by the legal-hold
  veto invariant test.
- **SC-011**: Every security/compliance event introduced here (SSO sign-in, SCIM provisioning, DSAR export,
  erasure, retention sweep, hold place/release, session revoke) produces exactly one append-only audit
  entry, and 0 of those payloads leak the personal data they concern.
- **SC-012**: The Admin Console performs members/roles, session listing+revocation (revoked session → `401`
  next request), SSO/SCIM status, audit-verify (`ok`/`brokenAt`), and effective-permission preview entirely
  through the product UI; 100% of its privileged actions are denied to non-admins server-side, and 0 panels
  blank-screen on an error path tested.
- **SC-013**: No new route returns HTTP `500` for well-formed-but-rejected input (invalid assertion,
  unknown scope, malformed SCIM body, bad retention query, unauthorized request); every such case returns a
  typed machine-readable error (SCIM endpoints per SCIM error schema).

## Assumptions

- **Epics 041, 042, 056 are delivered first.** Real auth + the single `resolvePrincipal` seam +
  membership-backed roles (041), the wired hash-chained append-only audit ledger with verify (042), and the
  effective-permission preview/explain engine + group grants over team nodes & membership edges (056) all
  exist. This epic plugs SSO into the seam, surfaces audit-verify and the preview in the Admin Console, and
  reuses group grants as the SCIM target — it does not re-implement any of them.
- **`resolvePrincipal` is the only auth seam.** SSO adds a credential-resolution path behind that single
  function (`apps/sync-server/src/context.ts`); routes are untouched (Art. X). This is the deliberate swap
  point named in 041's assumptions.
- **SSO scope for v1**: SAML 2.0 (SP-initiated, signed assertions) and OIDC (authorization-code flow with
  PKCE) against standard IdPs (Okta, Entra ID, Google Workspace). SP-initiated is the default; IdP-initiated
  SAML is optional. A port + adapter is built so additional protocols/IdPs slot in without route changes
  ("ports before runtimes").
- **JIT provisioning is opt-in per connection**; off by default. With it off, SSO requires a pre-existing
  membership (created by SCIM or an admin). This is the safe default.
- **Break-glass**: every SSO-enforced workspace retains at least one owner with password access so an IdP
  misconfiguration cannot lock out the workspace (mirrors 041's last-owner protection).
- **SCIM scope for v1**: SCIM 2.0 Users and Groups with create/replace/patch/deactivate; bulk and full
  filtering beyond what common IdPs send are out of scope but the schema/error conventions are conformant.
  SCIM auth is a per-connection bearer token (distinct principal), shown once at creation like an epic-041
  API key.
- **Deprovision = tombstone, not hard-delete.** A leaver's membership/group edge is soft-deleted so audit
  history and re-provisioning stay intact; hard deletion of identity data is never used (Art. V).
- **Erasure = crypto-shred + pseudonymise, never DELETE of history.** Personal content is stored encrypted
  under a per-subject key; erasure destroys that key and pseudonymises plaintext references. This is the
  only erasure mechanism (Art. V + Art. VIII) — the append-only triggers on `crdt_ops`/`audit_log` remain
  in force and are relied upon, not weakened. Where legacy data lacks per-subject encryption, erasure
  pseudonymises in place; introducing the per-subject key envelope is part of this epic's plan.
- **Subject subgraph boundary**: a subject is a person/account; their subgraph is bounded by incident edges
  and authorship within one workspace. Cross-subject content (shared threads) is included only as the
  subject's own contributions + minimal connecting references (data-minimisation), not the other party's PII.
- **Retention scope is a NovaQL-style query** reusing the existing query engine (novaql package) so rules
  are expressed and validated with line/col errors; the sweeper runs as a durable background job (not a
  per-request side effect).
- **Legal hold = veto edge.** A hold is a node + veto edges to covered data; the sweeper and eraser check
  for an inbound veto edge before removing/destroying anything. Query-scoped holds re-evaluate scope so
  later-matching data is covered. This reuses the graph relationship model (no new deletion-blocking
  subsystem).
- **Admin Console is web-first** (`apps/web`), composed over existing routes; mobile parity for admin is
  out of scope for v1. Console logic lives in shared packages (`api-client`, `view-blocks`) per Art. X.
- **Durability**: SSO config, SCIM tokens, retention rules, legal holds, DSAR/erasure job records, and
  per-subject keys are persisted in PostgreSQL with `workspace_id` (new tables/columns via the SQL
  migration runner) — none are in-memory (Security Requirements).
- **Observability & adversarial review**: SSO, SCIM provisioning, erasure, and the legal-hold/erasure
  collision are risky slices and receive a focused red-team pass beyond invariant suites (Workflow & Quality
  Gates), with structured logging + request ids on all new services.
- **Named safety invariant (Art. I)**: this feature is guarded by named invariants proven by an invariant
  test suite — *(1) right-to-erasure renders all subject PII unreadable while the append-only audit chain
  still verifies `ok: true` with zero history rows deleted; (2) an active legal hold vetoes every retention
  sweep and erasure over the data it covers; (3) an SSO assertion can never resolve a role higher than the
  one stored in `workspace_members`, nor resolve a principal across a workspace boundary.*
