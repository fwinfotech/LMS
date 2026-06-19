# Feature Specification: Certificates

**Feature ID:** `020-certificates`
**Status:** Implemented
**Inputs:** `speckit-prompts/020-certificates/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

When a learner finishes a course, the platform issues exactly one verifiable certificate of completion
that the learner can list, that anyone can independently verify as genuine using a public code, and that
an authorized person can revoke if it was issued in error — so that achievements are trustworthy and
tamper-evident, and a certificate is never issued before the learner has actually earned it.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want a certificate issued once I have completed a course, so that I
  receive trustworthy proof of completion.
  - Acceptance (Given/When/Then):
    - Given I have completed every required lesson for a course (course progress is 100%), When issuance
      is evaluated, Then exactly one certificate is issued to me for that course, recording the course,
      the issuing organization, the issue date, and a unique public identifier.
    - Given I have NOT yet completed the course (progress below 100%, or the course has no lessons), When
      issuance is evaluated, Then no certificate is issued and no public identifier is created.
    - Given a certificate has already been issued to me for a course, When issuance is re-evaluated, Then
      no second certificate is issued and the existing one is returned.

- **P2:** As a learner, I want to list the certificates I have been issued, so that I can keep and share
  proof of my achievements.
  - Acceptance: Given certificates have been issued to me, When I open my certificates, Then I see each
    one with its course, status, issue date, and a public verification code, ordered most-recent-first.

- **P3:** As any member of the public (for example, an employer), I want to verify a certificate using
  only its public code, so that I can confirm it is genuine, current, and unrevoked without an account.
  - Acceptance: Given a genuine, unrevoked certificate's public code, When I verify it, Then I am told it
    is valid along with the course and issue date; Given a revoked code, When I verify it, Then I am told
    it is not valid and that its status is revoked; Given an unknown code, When I verify it, Then I am
    told only that it is not valid, exposing nothing else; Given many rapid verification attempts from one
    source, When the platform detects them, Then it limits the rate.

- **P4:** As an instructor or organization administrator, I want to revoke a certificate that was issued
  in error and record why, so that an invalid credential can no longer be verified as genuine.
  - Acceptance: Given an issued certificate, When an authorized person revokes it with an optional reason,
    Then later verification of that certificate reports it as not valid (revoked), the action is recorded
    in the tamper-evident trail, and only people authorized to manage members in that organization can
    perform the revocation.

## Functional requirements

- **FR-001:** The system MUST evaluate a learner's course progress and MUST issue a certificate only when
  the course is fully complete (progress is 100% and the course has at least one lesson); it MUST NOT
  issue a certificate before completion.
- **FR-002:** The system MUST issue at most one active certificate per learner per course; repeated
  issuance requests for the same learner and course MUST be safe and return the existing certificate
  rather than create a duplicate.
- **FR-003:** The system MUST record, for each issued certificate, the learner, the course, the issuing
  organization, the issue date, and a unique, non-guessable public identifier.
- **FR-004:** The system MUST provide a public way to verify a certificate by its public identifier,
  returning whether it is valid along with its status (issued or revoked).
- **FR-005:** On verification of a genuine unrevoked certificate, the system MUST disclose only the
  minimum non-personal details (course and issue date) and MUST NOT expose other personal data.
- **FR-006:** The system MUST make certificate identifiers non-enumerable and MUST rate-limit the public
  verification path (default 30 attempts per minute per source) so an attacker cannot discover which
  certificates exist by guessing.
- **FR-007:** The system MUST allow only a person authorized to manage members in the relevant
  organization to revoke a certificate, and MUST allow a revocation reason to be recorded.
- **FR-008:** The system MUST cause a revoked certificate to verify as not valid thereafter, while
  preserving its original issuance record (status flips to revoked; the row is not deleted).
- **FR-009:** The system MUST ensure each certificate belongs to exactly one organization and MUST never
  allow a person in one organization to read, issue, or revoke another organization's certificates.
- **FR-010:** The system MUST record certificate issuance and revocation as sensitive actions in the
  append-only, tamper-evident trail, with the actor, time, and (for revocation) reason.
- **FR-011:** The system MUST emit a durable state-change event on issuance and on revocation so that
  downstream capabilities (gamification, notifications) can react without being called directly.
- **FR-012:** A learner may issue their own certificate; a member-manager may issue a certificate on
  behalf of another learner in the same organization. Anyone else MUST be refused.
- *(deferred — not built in this slice)* [NEEDS CLARIFICATION: branded downloadable PDF document with an
  embedded QR code, asynchronous document-generation worker, cryptographic content hash/signature, and a
  consent gate on the publicly verifiable name — described in the plan but not implemented here.]
- *(deferred)* [NEEDS CLARIFICATION: grade-threshold completion criteria — the built rule is
  required-progress-only (100% lessons); no grade gate.]
- *(deferred)* [NEEDS CLARIFICATION: `Idempotency-Key` header on issue/revoke — idempotency is achieved
  via the unique (tenant, course, learner) constraint and revoke being a no-op when already revoked,
  rather than a request key.]

## Key entities (plain-language business concepts)

- **Certificate:** a credential issued to one learner for one course within one organization; has a
  unique public verification code (serial), a status (issued or revoked), an issue date, and — when
  revoked — a revocation time and reason.
- **Completion check:** the rule that determines whether a learner has earned a certificate — derived
  from course progress (100% of lessons completed); evaluated against the learner's standing at
  issuance time. (Not a stored entity; read from the progress capability.)
- **Verification result:** the public outcome of checking a certificate code — valid or not valid — with
  the status and minimal non-personal details for a known code, and nothing beyond "not valid" for an
  unknown code.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of certificates are issued only after a course is complete; across the test suite,
  0 certificates are issued for learners below 100% progress (or for courses with no lessons).
- **SC-002:** Re-requesting a certificate for the same learner and course at least 3 times produces
  exactly 1 active certificate (same identifier returned each time).
- **SC-003:** 100% of genuine, unrevoked certificates verify as valid, and 100% of revoked certificates
  verify as not valid, when checked by their public code.
- **SC-004:** A public verifier sees no personal data — 0 personal-data fields are exposed in any
  verification response; an unknown code reveals only "not valid".
- **SC-005:** 0 certificate identifiers can be discovered by enumeration across the test suite, and
  verification requests beyond the rate limit (default 30 per minute per source) are refused.
- **SC-006:** 0 cross-organization certificate reads, issuances, or revocations succeed.
- **SC-007:** 100% of issuance and revocation actions appear in the append-only trail with the actor,
  time, and (for revocation) reason where supplied.

## Assumptions

- Assumes feature 016 (progress tracking) is delivered (provides the computed course-completion
  percentage used to evaluate the no-cert-before-completion gate).
- Assumes feature 015 (enrollments) and 011/012 (courses/lessons) are delivered (progress is computed
  only for enrolled learners against published lessons).
- Assumes feature 006 (tenancy & organizations) is delivered (provides the organization a certificate
  belongs to and the tenant scope).
- Assumes feature 008 (auth/authorization) is delivered (provides the principal, member-manage policy
  for issue-on-behalf and revoke).
- Assumes feature 003 (jobs & events foundation) is delivered (provides the transactional outbox used to
  emit `CertificateIssued` / `CertificateRevoked`).
- Assumes feature 001 (platform foundation) is delivered (provides the typed-error envelope, rate
  limiting for the public verify path, and the audit-record port) and 025 (audit) realizes the
  hash-chained append-only trail.
- Default public-verification rate limit is 30 attempts per minute per source. The branded PDF document,
  QR code, signing/hashing, async generation worker, and consent gate envisioned in the source prompt are
  **out of scope for this slice** and tracked as follow-ups.

**Implements** CERT; **satisfies** Articles II, VII, X (and IV, V, XIV as inherited).

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.
