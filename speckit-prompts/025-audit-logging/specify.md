Every sensitive action on the platform — a role or permission change, an enrollment change, a grade change, a certificate being issued or revoked, a consent decision, an administrator signing in or impersonating someone, and any look at personal data — is written into a permanent, tamper-evident trail that an administrator can review and report on without ever exposing the personal data behind those actions, so the organization can prove who did what and when and trust that the record has not been altered.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a compliance administrator, I want every sensitive action to be recorded in a permanent trail that cannot be altered or deleted, so that I have a trustworthy account of who did what, to whom, and when.
    Acceptance (Given/When/Then):
    - Given a sensitive action takes place (for example a role change, a grade change, or a certificate issuance), When it completes, Then a single trail entry is added capturing who acted, the action, the affected subject or record, the moment, and the originating context, and nothing previously recorded is changed.
    - Given any existing trail entry, When anyone attempts to edit or delete it, Then the attempt is refused and the entry remains exactly as written.
    - Given a sequence of recorded entries, When their integrity is checked, Then any insertion, removal, or modification anywhere in the sequence is detectable.
- P2: As a compliance administrator, I want to search and filter the trail by who, what, when, and which record, so that I can investigate a specific incident or produce evidence on demand.
    Acceptance (Given/When/Then):
    - Given a populated trail, When I filter by actor, action type, affected record, or a date range, Then I see only the matching entries in time order, restricted to my own organization.
    - Given a filtered result, When I export it, Then I receive a machine-readable report of exactly those entries.
- P3: As a compliance administrator, I want the trail to show what happened without revealing the personal data itself, so that reviewing the record never becomes a new way to leak personal data.
    Acceptance (Given/When/Then):
    - Given an entry about an action on personal data, When I view it, Then I see references and non-identifying descriptors but not the underlying personal data values.
    - Given I lack the authority to view the trail, When I attempt to read it, Then access is refused.

Functional requirements:
- FR-001: The system MUST record each sensitive action as a single trail entry capturing who acted, the action performed, the affected subject or record, the exact time, and the originating context (such as the request that caused it).
- FR-002: The system MUST treat the trail as permanent and append-only: no entry can ever be edited or removed once written, and corrections are expressed only by adding new entries.
- FR-003: The system MUST make the trail tamper-evident, so that any insertion, deletion, or modification of any entry can be detected, including reordering of the sequence.
- FR-004: The system MUST record a sensitive action exactly once, with no missing entries for in-scope actions and no duplicate entries for a single action.
- FR-005: The system MUST capture, at minimum, the following sensitive actions: role or permission changes, enrollment changes, grade changes, certificate issuance and revocation, consent decisions, administrator sign-in and impersonation, and access to personal data.
- FR-006: The system MUST let an authorized administrator search and filter the trail by actor, action type, affected record, and time range, and view results in time order.
- FR-007: The system MUST let an authorized administrator export a filtered set of trail entries as a machine-readable report.
- FR-008: The system MUST present the trail so that it describes what happened using references and non-identifying descriptors, without exposing the personal data values behind those actions.
- FR-009: The system MUST keep every trail entry scoped to a single organization, with no path for one organization to see another's entries.
- FR-010: The system MUST restrict reading, searching, and exporting the trail to people who hold the authority to review it, and refuse all others.
- FR-011: The system MUST present the trail and its reports in the reviewer's chosen language with timestamps shown in their timezone, while the entries themselves are stored against a single absolute timeline.
- FR-012: The system MUST keep recording the trail reliably without slowing down or blocking the action being recorded.
- FR-013: The set of actions treated as sensitive MUST be defined as a reviewable catalogue so new sensitive actions can be added consistently. [NEEDS CLARIFICATION: the authoritative launch catalogue of auditable actions and the exact descriptor captured for each]
- FR-014: The system MUST define how trail integrity is anchored over time so the whole sequence can be independently verified. [NEEDS CLARIFICATION: the tamper-evidence/chaining scheme and how often the chain is anchored or sealed]
- FR-015: The system MUST define which parts of an entry are shown in full, referenced, or hidden when personal data is involved. [NEEDS CLARIFICATION: the personal-data redaction rules per field and per action type]

Key entities (plain-language business concepts, with key attributes/relationships):
- Audit entry: one permanent record of a single sensitive action — who acted, the action, the affected subject or record, the moment, the originating context, and an integrity marker linking it to the rest of the sequence; belongs to one organization.
- Actor: the person or system identity that performed the action, captured as a reference, not as personal data.
- Auditable action: a named kind of sensitive action in the reviewable catalogue, with rules for what is captured and what is hidden when personal data is involved.
- Affected record reference: a non-identifying pointer to the subject or record the action touched (for example, an enrollment, a grade, a certificate, or a consent decision).
- Integrity chain: the ordered linkage across entries that makes the trail tamper-evident and independently verifiable.
- Audit report: a machine-readable export of a filtered set of entries produced for review or evidence.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 100% of in-scope sensitive actions produce exactly one trail entry — zero missing and zero duplicate entries across all test scenarios.
- SC-002: 100% of attempts to edit or delete an existing trail entry are refused, and the entry is preserved unchanged.
- SC-003: 100% of tampering attempts (inserting, removing, reordering, or altering any entry) are detectable when the trail's integrity is checked.
- SC-004: An administrator can locate the entries for a specific incident using filters in 4 steps or fewer, with filtered results returned within 3 seconds for a trail of up to 1 million entries.
- SC-005: 0 personal-data values are exposed in trail views, reports, or exports across all test scenarios; only references and non-identifying descriptors appear.
- SC-006: 0% of unauthorized attempts to read, search, or export the trail succeed.
- SC-007: Recording a sensitive action adds no more than 50 milliseconds to the action it accompanies at the 95th percentile, and never blocks or fails the underlying action.

Assumptions:
- Assumes feature 002 is already delivered (provides the permanent append-only storage guarantee that prevents any later edit or deletion of trail entries).
- Assumes feature 001 is already delivered (provides the platform-wide contract for capturing a record on every sensitive action and the originating-context information attached to each request).
- Assumes feature 006 is already delivered (provides organization context so every trail entry is isolated to exactly one organization).
- Assumes feature 008 is already delivered (provides authenticated identity, roles, and resource-scoped authorization so the actor is known and only authorized reviewers can read the trail).
- This feature is intentionally built early so that later features (role/enrollment/grade/certificate/consent changes and administrator access) record into an established trail rather than each inventing its own; those features supply the action descriptors but the trail is owned here.
- Each sensitive action is recorded from a single source so it is never double-recorded by two different mechanisms. [NEEDS CLARIFICATION: confirm the single capture point for each action category]
- Default reviewer authority is the organization administrator and compliance role; the platform super-admin may review across organizations only where explicitly permitted. [NEEDS CLARIFICATION: the exact reviewer roles and any cross-organization review allowance]

Implements AUD; satisfies Articles II, IX, XIII.
