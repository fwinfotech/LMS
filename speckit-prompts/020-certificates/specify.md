When a learner meets a course's completion criteria, the platform issues a verifiable certificate of completion that the learner can view and download, that anyone can independently verify as genuine, and that an authorized person can revoke if it was issued in error — so that achievements are trustworthy, portable, and tamper-evident, and a certificate is never issued before the learner has actually earned it.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want a certificate issued automatically once I meet a course's completion criteria, so that I receive trustworthy proof of completion without asking anyone.
    Acceptance (Given/When/Then):
    - Given I have met every completion criterion for a course (all required progress recorded and any required grades finalized), When the criteria become satisfied, Then exactly one certificate is issued to me for that course, recording my name, the course, the issuing organization, the issue date, and a unique certificate identifier.
    - Given I have NOT yet met the completion criteria, When the platform evaluates my standing, Then no certificate is issued and no certificate identifier is created.
    - Given a certificate has already been issued to me for a course, When the criteria are re-evaluated, Then no second certificate is issued for the same learner and course.
- P2: As a learner, I want to view and download my issued certificate as a portable document, so that I can keep, print, or share it.
    Acceptance: Given a certificate has been issued to me, When I open my certificates, Then I see it and can obtain a portable, branded document showing my name, the course, the organization, the issue date, the unique identifier, and a way to verify it; Given the certificate document is still being prepared, When I open it, Then I see a clear in-progress state and the document becomes available without further action once ready.
- P3: As any member of the public (for example, an employer), I want to verify a certificate using only its public identifier or its printed code, so that I can confirm it is genuine, current, and unrevoked without needing an account.
    Acceptance: Given a genuine, unrevoked certificate's public identifier, When I verify it, Then I see confirmation it is valid along with the learner name, course, organization, and issue date; Given a revoked or non-existent identifier, When I verify it, Then I am told it is not valid and the reason (revoked or unknown) without exposing any other personal data; Given many rapid verification attempts, When the platform detects them, Then it limits the rate and never lets an attacker enumerate which identifiers exist.
- P4: As an instructor or organization administrator, I want to revoke a certificate that was issued in error and record why, so that an invalid credential can no longer be verified as genuine.
    Acceptance: Given an issued certificate, When an authorized person revokes it with a recorded reason, Then later verification of that certificate reports it as revoked, the action is recorded in the tamper-evident trail, and only people authorized for that course or organization can perform the revocation.

Functional requirements:
- FR-001: The system MUST evaluate a learner's standing against a course's completion criteria and MUST issue a certificate only when every criterion is met; it MUST NOT issue a certificate before the criteria are satisfied.
- FR-002: The system MUST issue at most one active certificate per learner per course, treating repeated evaluations or requests as safe so that no duplicate certificate is ever created for the same learner and course.
- FR-003: The system MUST record, for each issued certificate, the learner, the course, the issuing organization, the issue date, and a unique, non-guessable public identifier.
- FR-004: The system MUST prepare a portable, branded certificate document as background work that does not delay the moment of issuance, and MUST make the document available to the learner to view and download once prepared.
- FR-005: The system MUST embed in each certificate a tamper-evidence value derived from the certificate's contents, so that any later alteration of the recorded details can be detected during verification.
- FR-006: The system MUST provide a public way to verify a certificate by its public identifier or by a scannable printed code on the document, returning whether it is valid, revoked, or unknown.
- FR-007: The system MUST, on successful public verification of a genuine unrevoked certificate, disclose only the learner name, course, organization, and issue date, and MUST NOT expose any other personal data.
- FR-008: The system MUST make certificate identifiers non-enumerable and MUST limit the rate of public verification attempts so that an attacker cannot discover which certificates exist by guessing.
- FR-009: The system MUST allow only a person authorized for the relevant course or organization to revoke a certificate, and MUST require a recorded revocation reason.
- FR-010: The system MUST cause a revoked certificate to verify as not valid (revoked) thereafter, while preserving the original issuance record for the trail.
- FR-011: The system MUST ensure each certificate belongs to exactly one organization and MUST never allow a person in one organization to read, issue, or revoke another organization's certificates.
- FR-012: The system MUST record certificate issuance and revocation as sensitive actions in the tamper-evident, append-only trail, and MUST make issuance reliable and automatically retryable so a transient failure in preparing the document does not lose or duplicate the certificate.
- FR-013: The system MUST present the certificate document and its issuance details in the learner's chosen language and the organization's branding, with the issue date shown correctly for the learner's region. [NEEDS CLARIFICATION: which languages and branding variants are required at launch.]
- FR-014: The system MUST consent-gate any certificate flow that exposes a learner's personal data (such as showing the name on a publicly verifiable certificate), refusing the flow when the required consent is absent.
- [NEEDS CLARIFICATION: the exact completion-criteria-to-issuance rule per course — required progress only, required finalized grade above a threshold, or a combination defined by the instructor.]
- [NEEDS CLARIFICATION: the verification channels at launch — public identifier plus scannable code only, or also an external government-backed credential locker via the integrations capability.]
- [NEEDS CLARIFICATION: the allowed revocation reasons and whether a revoked certificate may later be re-issued after the error is corrected.]

Key entities (plain-language business concepts, with key attributes/relationships):
- Certificate: a credential issued to one learner for one course within one organization; has a unique public identifier, the learner name and course title as shown, the issue date, a tamper-evidence value, a status (issued or revoked), and a reference to its prepared document.
- Completion Criteria: the rule, defined per course, that determines when a learner has earned a certificate (required progress and/or a finalized grade threshold); evaluated against a learner's standing.
- Certificate Document: the portable, branded, downloadable representation of a certificate, prepared as background work and carrying the verification code; linked to its certificate.
- Verification Result: the public outcome of checking a certificate identifier or code — valid, revoked, or unknown — disclosing only the minimum details for a valid certificate.
- Revocation Record: the reason, time, and authorizing person for a certificate that was invalidated; linked to its certificate and preserved in the trail.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 100% of certificates are issued only after completion criteria are met; across the full test suite, 0 certificates are issued for learners who have not met the criteria.
- SC-002: Re-evaluating or re-requesting a certificate for the same learner and course at least 3 times produces exactly 1 active certificate.
- SC-003: 99% of certificate documents are available to view and download within 2 minutes of issuance.
- SC-004: 100% of genuine, unrevoked certificates verify as valid, and 100% of revoked certificates verify as revoked, when checked by their public identifier or printed code.
- SC-005: A public verifier sees no personal data beyond the learner name, course, organization, and issue date — 0 additional personal-data fields are exposed in any verification response.
- SC-006: 0 certificate identifiers can be discovered by enumeration across the test suite, and verification requests beyond the published rate limit (default 30 attempts per minute per source) are refused.
- SC-007: 0 cross-organization certificate reads, issuances, or revocations succeed across the full test suite.
- SC-008: 100% of issuance and revocation actions appear in the append-only trail with the actor, time, and reason where applicable.
- SC-009: A learner can locate and download an issued certificate in no more than 3 steps from their main learning view.

Assumptions:
- Assumes feature 016 (progress tracking) is already delivered (provides recorded lesson completion and computed course-completion status used to evaluate criteria).
- Assumes feature 019 (grading workflows) is already delivered (provides finalized grades used where completion criteria include a grade threshold); the certificate gate begins only once the completion and grading safety invariants are green.
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization a certificate belongs to and its branding).
- Assumes feature 013 (files & media) is already delivered (provides secure storage and fast delivery for the prepared, downloadable certificate document, never proxied through the main request path).
- Assumes feature 001 (platform foundation) is already delivered (provides the typed error model, safe-retry handling, rate limiting for the public verification path, paged result conventions, and the trail-recording contract) and feature 003 (jobs & events foundation) is available (provides reliable, retryable background processing and reliable delivery of state-change events).
- Assumes feature 009 (consent & compliance) is available for consent-gating personal-data exposure on publicly verifiable certificates; where 009 is not yet present, personal-data flows default to the platform's consent behavior.
- Default public-verification rate limit is 30 attempts per minute per source; an external government-backed credential locker is treated as out of scope unless confirmed; open criteria, verification-channel, language/branding, and revocation-reuse questions are flagged above as [NEEDS CLARIFICATION].

Implements CERT; satisfies Articles II, VII, X.
