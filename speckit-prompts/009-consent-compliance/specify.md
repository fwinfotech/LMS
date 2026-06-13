A person's privacy choices are recorded in a permanent, never-overwritten consent history, protected personal-data activities are blocked whenever the required permission is missing, and every person can exercise their data rights — get a copy of their data and ask to have it erased — so the platform honors each individual's choices and stays compliant with data-protection law.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a person whose data is processed, I want to give or withhold consent for a specific purpose and have that choice recorded permanently, so that there is a trustworthy record of what I agreed to and when.
    Acceptance (Given/When/Then):
    - Given I am presented with a consent request for a named purpose, When I grant it, Then a new consent record is added showing the purpose, the legal basis, the moment I agreed, the wording version I saw, and the evidence of my action, and nothing previously recorded is changed.
    - Given I previously granted consent for a purpose, When I withdraw it, Then a new withdrawal record is added (the earlier grant remains visible in history) and the purpose is treated as not-consented from that moment.
    - Given I view my consent history, When I open it, Then I see every grant and withdrawal in time order with their purposes and bases.
- P2: As a person interacting with the platform, I want any activity that needs my consent to be refused while that consent is absent, so that my data is only used the way I agreed.
    Acceptance (Given/When/Then):
    - Given a consent-gated activity for a purpose I have not consented to (or have withdrawn), When I or the platform attempts it, Then it is refused with a clear, machine-readable reason naming the missing consent, and no protected data is processed.
    - Given I hold valid consent for that purpose, When the same activity runs, Then it proceeds normally.
- P3: As a person whose data is held, I want to request a copy of all my personal data and request erasure, so that I can exercise my data-subject rights.
    Acceptance (Given/When/Then):
    - Given I request an export, When the request is fulfilled, Then I receive a complete, machine-readable copy of my personal data within the stated time window.
    - Given I request erasure, When it is processed, Then my personal data becomes permanently unrecoverable while the tamper-evident compliance history of who-did-what is preserved, and I am told the request is complete.

Functional requirements:
- FR-001: The system MUST record each consent decision as a new entry that captures the data subject, the purpose, the legal basis, the exact time, the version of the consent wording shown, and evidence of the action.
- FR-002: The system MUST treat the consent history as permanent and append-only: existing entries can never be edited or removed, and a change of mind is expressed only by adding a new grant or withdrawal entry.
- FR-003: The system MUST let a person grant and withdraw consent for each distinct purpose independently.
- FR-004: The system MUST determine current consent for a purpose from the most recent entry for that subject and purpose.
- FR-005: The system MUST refuse any consent-gated activity when the required consent for its purpose is absent, withdrawn, or expired, returning a clear reason that names the missing consent, and MUST NOT process protected personal data in that case.
- FR-006: The system MUST allow a consent-gated activity to proceed when valid consent for its purpose is present.
- FR-007: The system MUST let a person request and receive a complete, machine-readable copy of their personal data held across the platform.
- FR-008: The system MUST let a person request erasure of their personal data and, when fulfilled, render that data permanently unrecoverable while preserving the tamper-evident compliance and audit history.
- FR-009: The system MUST keep every consent record, export request, and erasure request scoped to a single organization with no cross-organization visibility.
- FR-010: The system MUST record consent decisions, export requests, and erasure requests as sensitive actions in the tamper-evident audit history without exposing the personal data itself.
- FR-011: The system MUST reject any externally supplied consent, export, or erasure instruction that is malformed or fails verification, before it affects any stored data.
- FR-012: The system MUST present consent requests, history, and outcomes in the person's chosen language with timestamps shown in their timezone.
- FR-013: The catalogue of consent-gated activities MUST be configurable so new protected flows can be added without re-deriving past consent. [NEEDS CLARIFICATION: which flows are consent-gated at launch — registration/profile PII, marketing, analytics, third-party sharing?]
- FR-014: The system MUST treat consent as expired after a defined validity period where law or policy requires re-consent. [NEEDS CLARIFICATION: retention/validity defaults per purpose, and whether re-consent is required on wording-version change]

Key entities (plain-language business concepts, with key attributes/relationships):
- Consent record: one permanent entry of a single consent decision — links a data subject to a purpose, with legal basis, decision (granted/withdrawn), timestamp, wording version, and evidence; belongs to one organization.
- Consent purpose: a named reason data may be used (e.g. account essentials, marketing, analytics), each with its current consent wording and version.
- Data subject: the individual whose personal data and consent choices are tracked.
- Consent gate: the rule binding a protected activity to the purpose(s) whose consent it requires.
- Data export request: a person's request for a copy of their data, with status and the produced copy.
- Erasure request: a person's request to remove their data, with status and the record that erasure was completed while compliance history was preserved.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 100% of consent records, once written, are never altered or deleted — attempts to change history are rejected in 100% of cases.
- SC-002: 100% of consent-gated activities are refused while the required consent is absent or withdrawn, with zero protected-data leaks in test scenarios.
- SC-003: A person can record a consent decision in 3 steps or fewer, and the decision is reflected in their history within 2 seconds.
- SC-004: A data-export request returns a complete copy of the person's data within 24 hours, with at least 99% of requests fulfilled in that window.
- SC-005: An erasure request renders the subject's personal data unrecoverable within 7 days while preserving 100% of the compliance/audit history entries.
- SC-006: 100% of withdrawals take effect immediately, so the next attempt at a gated activity for that purpose is refused with no delay.

Assumptions:
- Assumes feature 008 is already delivered (provides authenticated identity, organization context, roles, and resource-scoped authorization so requests can be tied to a known person and organization).
- Assumes feature 002 is already delivered (provides the permanent append-only storage guarantee for consent and audit history).
- Assumes feature 003 is already delivered (provides reliable background processing so export and erasure can be fulfilled off the request path).
- Erasure is achieved by making personal data permanently unreadable rather than by deleting compliance/audit history, so the append-only history and the right to erasure coexist. [NEEDS CLARIFICATION: confirm the exact erasure technique — render-key-unrecoverable vs. replace-with-non-identifying-placeholder]
- Consent record shape is who / what purpose / which basis / when / wording version / evidence; default legal bases and the initial purpose list are policy inputs. [NEEDS CLARIFICATION: the authoritative list of purposes, legal bases, and evidence captured]

Implements CNS; satisfies Articles VI, XVIII.
