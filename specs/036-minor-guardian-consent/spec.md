# Feature Specification: Minor & Guardian Consent

**Feature ID:** `036-minor-guardian-consent`
**Status:** Draft
**Inputs:** `speckit-prompts/036-minor-guardian-consent/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Capture each person's date of birth, recognise when someone is a child, and require a verified
parent or guardian to grant consent before any of that child's protected personal data is processed —
recording every such decision in the platform's permanent, never-overwritten consent history — so the
platform honours India's data-protection rules for children's data and protects minors by default.

> **Context (why this slice exists):** This closes a gap the consent capability (009) named explicitly:
> guardian/minor consent was "entirely absent" there — 009 records consent for an adult data subject
> against named purposes (who/what/legal-basis/timestamp/wording-version/evidence) and refuses
> consent-gated activities when consent is missing, but has no notion of age, of a minor, or of a third
> party consenting on someone's behalf. The profile capability (010) captures name, avatar, contact
> details, and preferences but has **no date-of-birth or age field** at all, and registration (008)
> never asks for one. This slice adds date-of-birth capture, minor detection against an age threshold,
> guardian-account linkage, and verifiable guardian consent — reusing 009's append-only ledger,
> consent gate, and subject-data export/erasure registry rather than building a parallel one.

## Clarifications

### Session 2026-06-20

- Q: Which guardian-verification method and assurance level is acceptable at launch (FR-009)? → A: **Configurable per tenant with a verified-contact challenge as the default floor** — a one-time challenge delivered to the guardian's already-verified email/phone, confirming control of that contact at the moment of consent; tenants may configure a stronger identity-check tier on top, but never below the verified-contact floor (DPDP "verifiable consent" is technology-neutral; a verified-contact challenge is the standard, fail-closed baseline).
- Q: Is the age threshold a single platform value of 18, or configurable per tenant/jurisdiction? → A: **Single platform default of 18 (DPDP), configurable per tenant with a hard floor of 18** — a tenant may raise the minor threshold above 18 but can never lower it below the DPDP minimum (protects minors by default while allowing stricter jurisdictions).
- Q: On reaching the age threshold, does the person auto-promote carrying existing consents forward, or must they re-grant and do guardian consents lapse (FR-013)? → A: **On reaching the threshold the person auto-promotes to self-consent and all guardian consents lapse (cease to be valid) and require the person to affirmatively re-grant for themselves; lapsed guardian consents remain visible in history and are never overwritten** (fail-closed and privacy-protective — consent given by another never silently becomes the adult's own).
- Q: What is the exact set of flows banned outright for minors versus merely guardian-gated? → A: **A named, configurable banned-category set whose floor — behavioural tracking/analytics beyond essential operation, profiling, automated decision-making/targeting, and advertising or marketing personalization — can be added to but never reduced for minors**; all other protected-data purposes remain guardian-gated (DPDP Sec. 9 bars tracking, behavioural monitoring, and targeted advertising directed at children).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As the platform, I want to know each person's date of birth and recognise when they are
  a minor, so that I can apply the right protections to a child's data from the moment they join.
  - Acceptance (Given/When/Then):
    - **Given** a person registers or edits their profile and supplies a date of birth, **When** it is
      saved, **Then** their minor-or-adult status is derived from it against the configured age
      threshold and is available to every other part of the platform that needs to apply protections.
    - **Given** a person whose recorded date of birth places them below the threshold, **When** any part
      of the platform checks their status, **Then** they are treated as a minor.
    - **Given** date of birth is protected personal data, **When** I supply it, **Then** it is captured
      only under the permission required for that field, and it is never exposed to people who are not
      entitled to see it.

- **P2:** As a minor's parent or guardian, I want to give or withhold verifiable consent for my child's
  protected data activities and have that choice recorded permanently, so that my child's data is only
  used the way I agreed and there is a trustworthy record of it.
  - Acceptance (Given/When/Then):
    - **Given** my child's account is linked to my guardian account and I am presented a consent request
      for a named purpose, **When** I grant it, **Then** a new consent entry is added showing it was made
      by me as the verified guardian on my child's behalf — with the purpose, legal basis, the moment I
      agreed, the wording version I saw, and the evidence that I was verified — and nothing previously
      recorded is changed.
    - **Given** I previously granted guardian consent for a purpose, **When** I withdraw it, **Then** a
      new withdrawal entry is added (the earlier grant remains visible in history) and the purpose is
      treated as not-consented for my child from that moment.
    - **Given** I open my child's consent state, **When** I view it, **Then** I see every guardian grant
      and withdrawal in time order with their purposes and bases, and only for children linked to me.

- **P3:** As the platform, I want to refuse a minor's protected personal-data flows whenever valid
  guardian consent is absent, and to never run behavioural monitoring or targeted processing on a minor
  at all, so that children are protected by default and not merely by a missing checkbox.
  - Acceptance (Given/When/Then):
    - **Given** a consent-gated activity on a minor's data and no valid guardian consent for its purpose,
      **When** it is attempted, **Then** it is refused with a clear, machine-readable reason naming the
      missing guardian consent, and no protected data is processed.
    - **Given** valid guardian consent exists for that purpose, **When** the same activity runs on the
      minor's data, **Then** it proceeds normally.
    - **Given** a minor, **When** any behavioural-tracking, profiling, or targeted/advertising-style flow
      is attempted on them, **Then** it is refused regardless of any consent on record.

## Functional requirements

- **FR-001:** The system MUST let a person's date of birth be captured at registration and viewed and
  edited on their profile, treating it as protected personal data captured only under the required
  permission.
- **FR-002:** The system MUST derive whether a person is a minor by comparing their date of birth to a
  configured age threshold, and MUST make that minor-or-adult status available to other capabilities so
  they can apply the right protections.
- **FR-003:** The system MUST let a minor's account be linked to a parent or guardian account, recording
  the relationship, and MUST allow more than one child to be linked to the same guardian.
- **FR-004:** The system MUST record each guardian consent decision as a new entry in the platform's
  permanent, append-only consent history, marked as made by the guardian on the minor's behalf and
  capturing the minor as the data subject, the acting guardian, the purpose, the legal basis, the exact
  time, the wording version shown, and the evidence that the guardian was verified — never altering any
  earlier entry.
- **FR-005:** The system MUST refuse any consent-gated activity on a minor's data when valid guardian
  consent for that purpose is absent, withdrawn, or expired, returning a clear reason that names the
  missing guardian consent, and MUST NOT process the protected personal data in that case.
- **FR-006:** The system MUST prohibit behavioural monitoring, tracking, profiling, and
  targeted/advertising-style processing of a minor's data unconditionally — no consent, guardian or
  otherwise, can enable it for a minor.
- **FR-007:** The system MUST let a verified guardian view the consents they hold for a linked child and
  withdraw any of them, with withdrawal taking effect immediately so the next attempt at that gated
  activity for the child is refused.
- **FR-008:** The system MUST gate age-restricted features so that a person recognised as a minor cannot
  reach a feature designated as adults-only.
- **FR-009:** The system MUST verify the guardian relationship before any guardian consent is treated as
  valid, using a configurable assurance level whose default floor is a **verified-contact challenge** — a
  one-time challenge delivered to the guardian's already-verified email or phone, confirming control of
  that contact at the moment consent is given. A tenant MAY configure a stronger identity-check tier on
  top of this floor but MUST NOT configure anything below it. The system MUST record the assurance level
  used as part of the consent evidence, and MUST refuse to honour any guardian consent recorded without
  at least the verified-contact-challenge evidence.
- **FR-010:** The system MUST ensure date of birth, guardian links, and guardian consents are honoured by
  the existing data-subject rights — included in a personal-data export and made unreadable on erasure —
  while preserving the tamper-evident consent and audit history.
- **FR-011:** The system MUST keep date of birth, guardian links, minor status, and guardian consents
  scoped to a single organization with no cross-organization visibility, and MUST never let one
  guardian act on a child who is not linked to them.
- **FR-012:** The system MUST record sensitive minor-protection actions — date-of-birth capture or
  change, guardian linkage, and guardian grant/withdrawal — in the tamper-evident audit history without
  exposing the underlying personal data.
- **FR-013:** When a person reaches the age threshold, the system MUST auto-promote them to self-consent
  and MUST treat all guardian consents held for them as lapsed (no longer valid) from that moment, so that
  consent-gated activities require the now-adult person to affirmatively re-grant consent for themselves;
  the lapsed guardian consents MUST remain visible in the append-only history and MUST NOT be overwritten,
  carried forward, or silently converted into the person's own grants.

## Key entities (plain-language business concepts)

- **Date of birth:** the protected profile field from which age and minor status are derived; captured at
  registration or on the profile under the required permission, belonging to one person in one
  organization.
- **Age threshold:** the policy age below which a person is recognised as a minor; a single platform
  default of 18 (India DPDP), configurable per tenant to a higher value but never lower than the DPDP
  floor of 18.
- **Minor status:** the derived, not-stored-as-truth indicator that a person is below the age threshold;
  consumed by other capabilities to apply protections.
- **Guardian link:** the recorded relationship binding a minor's account to a verified parent/guardian
  account; one guardian may have several linked children, each child has its guardian(s).
- **Guardian consent record:** a consent-history entry (reusing 009's append-only ledger) where the data
  subject is the minor but the decision was made by the verified guardian on the minor's behalf, carrying
  the verification evidence; subject to the same grant/withdraw/expiry rules as any consent.
- **Behavioural/targeted-processing ban:** a named, configurable set of processing categories refused for
  any minor outright, independent of consent. Its floor — behavioural tracking/analytics beyond essential
  operation, profiling, automated decision-making/targeting, and advertising or marketing personalization
  — may be added to per tenant but never reduced for minors; all other protected-data purposes remain
  guardian-gated rather than banned.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of accounts with a recorded date of birth below the threshold are recognised as
  minors, and that status is correct in 100% of checks across the test suite.
- **SC-002:** 100% of consent-gated activities on a minor's data are refused while valid guardian consent
  is absent or withdrawn, with zero protected-data leaks in test scenarios.
- **SC-003:** 100% of behavioural-tracking, profiling, and targeting attempts on a minor are refused,
  even when consent is on record, across the full test suite.
- **SC-004:** A guardian can record or withdraw a consent for a linked child in 3 steps or fewer, and the
  decision is reflected in the child's consent state within 2 seconds; withdrawal causes the very next
  attempt at that gated activity to be refused with no delay.
- **SC-005:** 0 cross-organization and 0 cross-family accesses succeed — no guardian ever sees or acts on
  a child not linked to them — across the full test suite.
- **SC-006:** 100% of guardian consents recorded without a verified guardian relationship are treated as
  invalid and do not unlock any gated activity.
- **SC-007:** 100% of date-of-birth values, guardian links, and guardian consents appear in the person's
  data export and become unreadable on erasure, while 100% of the consent/audit history entries are
  preserved.

## Assumptions

- Assumes feature **009** (consent & compliance) is delivered and provides the permanent append-only
  consent history, the consent gate that refuses an activity when its purpose is not consented, the
  configurable purpose catalogue, and the subject-data export/erasure registry — all reused here so
  guardian consent is recorded and enforced through the same ledger rather than a parallel one. (009
  flagged minor/guardian consent as out of scope and "entirely absent".)
- Assumes feature **010** (users & profiles) is delivered and provides the self-managed profile that date
  of birth is added to, and the rule that protected personal fields are captured only under the matching
  permission (the same gate that today protects contact details). Date of birth has no field in 010
  today. (inferred)
- Assumes feature **008** (auth/registration) is delivered and provides the registration flow that date
  of birth is collected during, and the authenticated identity used to tie a guardian to their action.
- Assumes feature **006** (tenancy & organizations) is delivered and provides the organization scope every
  date of birth, guardian link, and guardian consent is isolated to.
- The age threshold defaults to 18 (India DPDP) and is configurable per tenant to a higher value but
  never below the DPDP floor of 18. On reaching the threshold a person auto-promotes to self-consent and
  all guardian consents lapse, requiring the now-adult person to re-grant for themselves (see
  Clarifications and FR-013).
- Guardian-relationship verification is required for guardian consent to be valid; the concrete default is
  a verified-contact challenge to the guardian's verified email/phone, configurable per tenant to a
  stronger identity-check tier but never below that floor (see Clarifications and FR-009).

**Implements** CONSENT-MINOR; **satisfies** Articles IV, V, VI, X, XV.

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
