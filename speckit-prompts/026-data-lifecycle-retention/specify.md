Data on the platform follows a defined lifecycle from creation to disposal: items removed by users disappear from view but can be recovered for a grace period, each class of data is kept only for a defined retention window and then permanently disposed of on a schedule, an organization that leaves can take a complete copy of everything it owned, and personal-data erasure renders that data unrecoverable while the tamper-evident compliance history is preserved — so the platform keeps data no longer than it should, honors departures cleanly, and stays compliant with data-protection law.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an organization administrator, I want data my people remove to be hidden immediately but recoverable for a defined grace period before it is permanently disposed of, so that accidental deletions can be undone while old data does not linger forever.
    Acceptance (Given/When/Then):
    - Given a record is removed by an authorized person, When the removal completes, Then the record stops appearing in any list, search result, or detail view across the platform, yet still exists in a recoverable state.
    - Given a record is in its recoverable grace period, When an authorized administrator restores it, Then it reappears intact wherever it appeared before, with no duplication.
    - Given a record's grace period has elapsed, When the scheduled disposal runs, Then the record's data is permanently disposed of and can no longer be restored.
- P2: As a compliance owner, I want every class of data to be kept only for its defined retention window and then permanently disposed of on a regular, automatic schedule, so that the platform never holds data longer than policy or law allows.
    Acceptance (Given/When/Then):
    - Given a retention window is defined for a class of data, When an item of that class becomes older than its window, Then the scheduled disposal selects it and permanently disposes of it, leaving the tamper-evident compliance history intact.
    - Given the disposal schedule runs repeatedly or overlaps, When the same item would be selected more than once, Then it is disposed of at most once and the run never corrupts or double-processes data.
    - Given an item is still inside its retention window, When the disposal runs, Then that item is left untouched.
- P3: As an organization administrator leaving the platform, I want a complete, machine-readable copy of everything my organization owned and an orderly offboarding, so that we can take our data with us and have it removed afterwards.
    Acceptance (Given/When/Then):
    - Given an authorized administrator requests offboarding, When the export is fulfilled, Then a complete, structured copy of all data belonging to that organization is produced within the stated time window, with a manifest of what it contains.
    - Given the offboarding export has been delivered and confirmed, When disposal proceeds, Then the organization's data is permanently disposed of while the compliance/audit history of who-did-what is preserved.

Functional requirements:
- FR-001: The system MUST hide any soft-removed record from all lists, searches, detail views, and counts immediately upon removal, while keeping it recoverable.
- FR-002: The system MUST allow an authorized administrator to restore a soft-removed record to its prior state, without duplication, at any time within its grace period.
- FR-003: The system MUST permanently dispose of soft-removed records once their grace period elapses, after which restoration is no longer possible.
- FR-004: The system MUST hold a configurable retention window per class of data and MUST apply each window independently.
- FR-005: The system MUST run a scheduled, automatic disposal that selects items past their retention window and permanently disposes of them, on a defined cadence.
- FR-006: The system MUST ensure each candidate item is selected and disposed of at most once, so that repeated, overlapping, or interrupted disposal runs never double-process, corrupt, or skip data.
- FR-007: The system MUST leave any item still inside its retention window untouched by disposal.
- FR-008: The system MUST produce, on authorized request, a complete and machine-readable copy of all data belonging to a single organization, accompanied by a manifest describing its contents.
- FR-009: The system MUST permanently dispose of an organization's data on offboarding only after its export has been produced and confirmed, while preserving the tamper-evident compliance and audit history.
- FR-010: The system MUST execute personal-data erasure so the personal data becomes permanently unrecoverable while the append-only compliance/audit history is preserved, and MUST coordinate with the platform's data-rights erasure handling so the two never conflict.
- FR-011: The system MUST keep every soft-removal, restoration, retention window, disposal action, offboarding export, and erasure scoped to a single organization, with no cross-organization visibility or effect.
- FR-012: The system MUST record each disposal, restoration, offboarding export, and erasure as a sensitive action in the tamper-evident audit history, without exposing the personal data itself.
- FR-013: The system MUST never permanently dispose of or overwrite any record that the compliance history must retain, and MUST refuse any disposal that would do so.
- FR-014: The system MUST allow an administrator to preview which items a disposal run would affect before it runs, and to see the outcome after it runs.
- FR-015: The retention window per data class, and the grace period for recoverable removal, MUST be defined as policy inputs. [NEEDS CLARIFICATION: the authoritative retention window per data class — e.g. activity logs, removed courses/lessons, notifications, expired sessions, analytics events — and the default recoverable grace period]
- FR-016: The disposal schedule MUST run on a defined cadence. [NEEDS CLARIFICATION: purge cadence — nightly / hourly / weekly, and an off-peak run window]
- FR-017: The offboarding export MUST be produced in an agreed structured format. [NEEDS CLARIFICATION: offboarding export format and packaging, and whether large attached files are included inline or by reference]
- FR-018: The erasure-to-audit reconciliation outcome MUST be explicitly confirmable. [NEEDS CLARIFICATION: confirm that erasure renders personal data unrecoverable while the append-only audit history is provably preserved, and how that reconciliation is evidenced]

Key entities (plain-language business concepts, with key attributes/relationships):
- Removable record: any item that supports soft removal — carries a removed-at marker, the person who removed it, and a recoverable-until time; belongs to one organization.
- Retention policy: a rule binding a class of data to how long items of that class are kept before disposal; belongs to one organization (with platform defaults).
- Disposal run: one scheduled execution that selects past-window items, disposes of them at most once, and records what it affected; has a status, a cadence, and a preview.
- Offboarding request: an organization's request to leave — links to the produced export, a manifest, a confirmation state, and the subsequent disposal.
- Data export package: the complete machine-readable copy of an organization's data, with a manifest of its contents.
- Erasure action: the disposal of an individual's personal data that renders it unrecoverable while preserving the compliance history; coordinates with the platform's data-rights handling.
- Compliance-retained record: data the tamper-evident history must keep (audit and consent history) and which disposal must never destroy.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 100% of soft-removed records disappear from every view within 1 second of removal while remaining recoverable for their full grace period.
- SC-002: An authorized administrator can restore a soft-removed record in 3 steps or fewer, with zero duplicates created across 100% of restorations.
- SC-003: 100% of items past their retention window are permanently disposed of by the next scheduled run, and 0 items still inside their window are ever disposed of.
- SC-004: Repeated or overlapping disposal runs dispose of each candidate at most once, with 0 double-processing or corruption events across all test scenarios.
- SC-005: An organization-offboarding export is produced complete within 7 days, with at least 99% of requests fulfilled in that window and a manifest that accounts for 100% of exported data classes.
- SC-006: 100% of erasure actions render the personal data unrecoverable while preserving 100% of the compliance/audit history entries, with 0 audit rows destroyed.
- SC-007: 100% of disposal, restoration, offboarding, and erasure actions are recorded as sensitive actions in the tamper-evident history, with 0 instances of personal data exposed in those records.

Assumptions:
- Assumes feature 002 is already delivered (provides soft-delete conventions, permanent append-only storage for audit and consent history, and reliable scheduled background processing primitives).
- Assumes feature 009 is already delivered (provides the consent ledger, data-subject erasure handling, and the make-personal-data-permanently-unreadable technique that this feature coordinates with so the two erasure paths never conflict).
- Assumes feature 025 is already delivered (provides the tamper-evident, append-only audit history that disposal must preserve and into which lifecycle actions are recorded).
- Assumes feature 008 is already delivered (provides authenticated identity, organization context, roles, and resource-scoped authorization so lifecycle actions are tied to an authorized administrator within one organization).
- Assumes feature 006 is already delivered (provides the organization boundary used to scope retention, offboarding, and disposal).
- Erasure is achieved by making personal data permanently unreadable rather than by deleting compliance/audit history, so the append-only history and the right to erasure coexist. [NEEDS CLARIFICATION: confirm the exact erasure technique shared with feature 009]

Implements RET; satisfies Articles VI, IX.
