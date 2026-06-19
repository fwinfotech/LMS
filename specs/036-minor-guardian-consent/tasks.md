# Tasks: Minor & Guardian Consent

**Feature ID:** `036-minor-guardian-consent` · plan: `specs/036-minor-guardian-consent/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/minor-guardian` with domain/application/infrastructure/
  presentation folders and `minor-guardian.tokens.ts` (`GUARDIAN_LINK_REPOSITORY`,
  `GUARDIAN_CHALLENGE_REPOSITORY`, `GUARDIAN_CHALLENGE_SENDER`); declare OpenAPI tags `minors`,
  `guardians`. [CONSENT-MINOR]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `GuardianLink` (id, tenantId, guardianAccountId, minorAccountId,
  relationship, status, verifiedAt, verifiedVia, createdAt, updatedAt, deletedAt;
  `@@unique([tenantId, guardianAccountId, minorAccountId])`, `@@index([tenantId, guardianAccountId])`,
  `@@index([tenantId, minorAccountId])`, `@@map("guardian_link")`) and `GuardianVerificationChallenge`
  (id, tenantId, guardianAccountId, minorAccountId, purpose?, assuranceLevel, tokenHash, expiresAt,
  usedAt?, createdAt; `@@index([tenantId, guardianAccountId, minorAccountId])`,
  `@@map("guardian_verification_challenge")`); add nullable `dateOfBirth DateTime? @db.Date` column to the
  existing `UserProfile` model (010); generate one additive migration; update the test-harness TRUNCATE
  list with the two new tables. [CONSENT-MINOR]
- [ ] T011 [test] Schema/invariant test: `guardian_link` rejects a duplicate `(tenant, guardian, minor)`
  row (unique), cross-tenant reads of links/challenges return 0, and guardian `consent_record` entries
  remain under the 009 `lumen_block_mutation` append-only trigger (no UPDATE) —
  `minor-guardian.invariant.test.ts`. [CONSENT-MINOR]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value objects + helpers in `domain/`: `AgeThreshold` (floor 18, raise-only;
  `fromPolicy(value)` rejecting `< 18`), `MinorStatus` (`isMinor(dateOfBirth, threshold, now) =
  ageYears(dob, now) < threshold`, no-DOB → not-a-minor), `AssuranceLevel` (ordered `verified_contact` <
  `identity_check`; `meetsFloor()`), `BannedCategory` (floor set `behavioural_tracking`, `profiling`,
  `automated_decisioning`, `advertising_personalization`; `isBanned(purpose, extra)`). [CONSENT-MINOR]
- [ ] T021 [test] Domain unit tests `minor-status.domain.test.ts`: age derivation across the birthday
  boundary, threshold floor rejects `< 18`, no-DOB handling, assurance ordering/floor, banned-category
  mapping (floor + tenant extra, never reduced). [CONSENT-MINOR]
- [ ] T022 [domain] Domain ports + typed errors in `domain/`: `GuardianLinkRepository` and
  `GuardianChallengeRepository` port interfaces, `GuardianChallengeSender` port; typed errors
  `GuardianVerificationFailedError` (403 `guardian_verification_failed`), `NotYourWardError`
  (403 `not_your_ward`), `MinorBannedCategoryError` (403 `minor_banned_category`),
  `MinorAccessDeniedError` (403 `minor_access_denied`), `GuardianLinkStateError`
  (409 `invalid_state`). [CONSENT-MINOR]
- [ ] T023 [test] Unit test `guardian-errors.domain.test.ts`: each typed error carries its machine-readable
  code + HTTP status; assurance-below-floor maps to `guardian_verification_failed`. [CONSENT-MINOR]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `MinorStatusService` in `application/minor-status.service.ts`: `isMinor(tenantId,
  dateOfBirth, now)` reading `minorAgeThreshold` via 006 `PolicyRepository`, `getMyStatus(principal)` →
  `MinorStatusView`, `assertNotMinor(principal)` (throws `MinorAccessDeniedError`) backing `@AdultsOnly()`;
  Clock injected. [CONSENT-MINOR]
- [ ] T031 [test] `minor-status.service.test.ts`: derives minor/adult against a stubbed threshold policy,
  honors a raised threshold, returns `hasRecordedDob:false`/`isMinor:false` with no DOB, `assertNotMinor`
  throws for a minor (clock injected, deterministic). [CONSENT-MINOR]
- [ ] T032 [app] `GuardianLinkService` in `application/guardian-link.service.ts`: `requestLink` (validate
  target is a minor in-tenant + not self, dedup active link → 409, create `pending` link, issue a
  `GuardianVerificationChallenge` via the sender), `confirmLink` (verify fresh/unused/unexpired token →
  mark link `active`, set `verifiedAt`/`verifiedVia`), `revokeLink` (mark `revoked`), `listMyWards`
  (filter by `guardianAccountId`, active links only) → `GuardianWardView[]`; Clock + IdGenerator injected;
  writes `guardian.linked`/`guardian.link_revoked` audit. [CONSENT-MINOR]
- [ ] T033 [test] `guardian-link.service.test.ts`: request issues a challenge, duplicate active link →
  409, self-link/non-minor → 422, confirm with wrong/expired/used token → 403, revoke flips status,
  `listMyWards` returns only the caller's active wards. [CONSENT-MINOR]
- [ ] T034 [app] `GuardianConsentService` in `application/guardian-consent.service.ts`: `record(principal,
  minorAccountId, purpose, granted, challengeToken)` — assert active link (`not_your_ward`), verify a
  fresh challenge for that purpose at floor assurance (`guardian_verification_failed`), reject banned
  categories before consent is consulted (`minor_banned_category`), then delegate to 009
  `ConsentService.record` with `subjectId = minor` and sanitized evidence `{ guardianRef, assuranceLevel,
  challengeRef }`; writes `guardian.consent_granted`/`guardian.consent_withdrawn` audit. [CONSENT-MINOR]
- [ ] T035 [test] `guardian-consent.service.test.ts`: records a grant/withdrawal to the 009 ledger with the
  minor as subject and hashed guardian evidence, refuses without an active link, without a fresh challenge,
  and refuses a banned-category purpose even when a grant is requested (clock + ports stubbed). [CONSENT-MINOR]
- [ ] T036 [app] `GuardianConsentResolver` in `application/guardian-consent.resolver.ts`:
  `resolve(tenantId, minorAccountId, purpose, now) → 'allowed' | 'banned' | 'guardian_consent_missing'` —
  short-circuit `banned` before consent, else require a live `active` link AND a latest non-expired grant
  whose evidence carries ≥ `verified_contact`, and treat all guardian entries as lapsed when the subject is
  no longer a minor (derived, fail-closed). [CONSENT-MINOR]
- [ ] T037 [test] `guardian-consent-resolver.test.ts`: banned purpose → `banned` even with a grant; valid
  link + floor-evidence grant → `allowed`; revoked link / missing floor evidence / no grant →
  `guardian_consent_missing`; subject over threshold → grant lapses to `guardian_consent_missing`. [CONSENT-MINOR]
- [ ] T038 [app] Extend 010 `ProfileService.updateMyProfile` to accept optional `dateOfBirth`, gated by a
  new `date_of_birth` consent purpose (mirroring the existing `contact_details`/`phone` gate); validate the
  date at the boundary (calendar date, not future, plausible age) and write `minor.dob_recorded`/
  `minor.dob_changed` audit (no DOB value in the record). [CONSENT-MINOR]
- [ ] T039 [test] `profile-dob.service.test.ts`: writing DOB without the `date_of_birth` consent →
  `consent_required` (403), with consent persists the date, malformed/future/implausible date →
  `validation_failed` (422), audit carries refs but no DOB value. [CONSENT-MINOR]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaGuardianLinkRepository` in `infrastructure/prisma-guardian-link.repository.ts`
  implementing `GuardianLinkRepository` (create pending, activate, revoke/soft-delete, findActive(tenant,
  guardian, minor), listActiveByGuardian, listActiveByMinor) — every query tenant-scoped. [CONSENT-MINOR]
- [ ] T041 [test] `guardian-link.integration.test.ts`: link persists once (unique enforced), activation
  sets `verifiedAt`/`verifiedVia`, revoke flips status, cross-tenant reads see nothing (local Postgres). [CONSENT-MINOR]
- [ ] T042 [infra] `PrismaGuardianChallengeRepository` in
  `infrastructure/prisma-guardian-challenge.repository.ts` implementing `GuardianChallengeRepository`
  (create with hashed token + expiry, findOpen(tenant, guardian, minor, purpose), markUsed) — token stored
  hashed, never cleartext. [CONSENT-MINOR]
- [ ] T043 [test] `guardian-challenge.integration.test.ts`: a fresh challenge confirms once, a used token
  is rejected on replay, an expired token is rejected, token persisted only as hash (local Postgres). [CONSENT-MINOR]
- [ ] T044 [infra] `GuardianContactChallengeSender` in
  `infrastructure/guardian-contact-challenge.sender.ts` implementing `GuardianChallengeSender` — delivers
  the one-time token to the guardian's verified contact inline (mirroring 009's inline fulfilment; worker
  delivery deferred). [CONSENT-MINOR]
- [ ] T045 [test] `guardian-challenge-sender.test.ts`: sender resolves the guardian's verified contact and
  emits the token once; no token value is logged. [CONSENT-MINOR]
- [ ] T046 [infra] `MinorGuardianDataProvider` + `MinorGuardianDataEraser` in `infrastructure/` — export
  DOB + guardian links + guardian consents for a subject; on erasure scrub the profile DOB and
  pseudonymize/soft-delete `GuardianLink` rows for either party while leaving the `consent_record`/audit
  history intact. [CONSENT-MINOR]
- [ ] T047 [test] `minor-guardian-data-rights.integration.test.ts`: export of a child returns DOB + links +
  guardian consents; erasure scrubs DOB + links but preserves the consent/audit history (local Postgres). [CONSENT-MINOR]

## Phase 6 — Presentation
- [ ] T050 [api] `GuardianController` in `presentation/guardian.controller.ts` under `JwtAuthGuard`:
  `POST /v1/guardians/links` (201, `Idempotency-Key`), `POST /v1/guardians/links/:linkId/confirm` (200,
  `Idempotency-Key`), `POST /v1/guardians/links/:linkId/revoke` (200, `Idempotency-Key`),
  `GET /v1/guardians/wards` (200, paginated `GuardianWardView[]`),
  `POST /v1/guardians/wards/:minorAccountId/consents` (201, `Idempotency-Key`); class-validator DTOs
  (`whitelist`/`forbidNonWhitelisted`); principal supplies tenant + guardian; OpenAPI tag `guardians`. [CONSENT-MINOR]
- [ ] T051 [test] `guardian.controller.integration.test.ts`: link request → challenge → confirm → ward
  consent flips a gated flow deny→allow; `not_your_ward` and `minor_banned_category` 403s; revoke → next
  attempt refused; ward listing excludes unlinked children. [CONSENT-MINOR]
- [ ] T052 [api] Add `GET /v1/me/minor-status` (200 `MinorStatusView`) to the profile/minor controller and
  the optional `dateOfBirth` field to the existing `PATCH /v1/me/profile` DTO (010); add an `@AdultsOnly()`
  guard delegating to `MinorStatusService.assertNotMinor`; OpenAPI tag `minors`; regenerate
  `@repo/api-client`. [CONSENT-MINOR]
- [ ] T053 [test] `minor-status.controller.integration.test.ts`: `GET /v1/me/minor-status` returns the
  derived status, `PATCH /v1/me/profile` with `dateOfBirth` enforces the `date_of_birth` consent gate, and
  an `@AdultsOnly()` route returns `403 minor_access_denied` for a minor. [CONSENT-MINOR]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `MinorGuardianModule` imports `AuthModule`, `UsersModule` (010), `ConsentModule` (009),
  `TenantsModule` (006); provides `MinorStatusService`, `GuardianLinkService`, `GuardianConsentService`,
  `GuardianConsentResolver` and binds `GUARDIAN_LINK_REPOSITORY`/`GUARDIAN_CHALLENGE_REPOSITORY`/
  `GUARDIAN_CHALLENGE_SENDER`; exports `MinorStatusService` + `GuardianConsentResolver`. [CONSENT-MINOR]
- [ ] T061 [wire] In `onModuleInit`, register `MinorGuardianDataProvider`/`MinorGuardianDataEraser` into
  009's `SubjectDataRegistry` (like `ConsentModule.onModuleInit`); seed the `minorAgeThreshold` (`'18'`,
  validator `>= 18`), `guardianAssuranceLevel` (`'verified_contact'`, raise-only),
  `minorBannedCategoriesExtra` (`''`, add-only) entries in 006's `POLICY_CATALOG`/`defaultPolicies()`. [CONSENT-MINOR]
- [ ] T062 [wire] Extend 009's `ConsentGateGuard` to consult `GuardianConsentResolver` for a minor subject
  (banned → 403 `minor_banned_category`; `guardian_consent_missing` → 403; `allowed` → proceed) while the
  adult `isGranted` path is unchanged. [CONSENT-MINOR]
- [ ] T063 [test] `consent-gate-minor.integration.test.ts`: a `@RequiresConsent`-protected route on a
  minor's data is refused until a valid guardian grant exists, allowed after, refused again after
  revoke/withdraw, and refused unconditionally for a banned category. [CONSENT-MINOR]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 DERIVED-MINOR-STATUS: minor-or-adult is computed on read from DOB + threshold; no persisted
  `is_minor` flag exists and status flips correctly across the birthday boundary (D2, FR-002).
- [ ] INV-2 THRESHOLD-FLOOR-18: the `minorAgeThreshold` policy validator rejects any value `< 18`; a
  raise above 18 is accepted (D3, FR-002).
- [ ] INV-3 BANNED-CATEGORY-UNCONDITIONAL: a banned-category purpose is refused for a minor even with a
  guardian grant on record; the deny short-circuits before consent is consulted (D8, FR-006, SC-003).
- [ ] INV-4 LIVE-LINK-AND-FLOOR-EVIDENCE: a guardian consent unlocks a flow only while an `active`
  `GuardianLink` exists AND the evidence carries ≥ `verified_contact`; a revoked link or below-floor
  evidence never unlocks it (D6/D10, FR-009, SC-006).
- [ ] INV-5 LAPSE-ON-PROMOTION: when the subject is no longer a minor, all guardian-acting entries cease to
  satisfy the gate, remain in the append-only history, and are never overwritten or carried forward (D7,
  FR-013).
- [ ] INV-6 NO-CROSS-FAMILY: a guardian acts only on minors with an `active` link to them and the ward
  listing filters by `guardianAccountId` — no cross-family read or write succeeds (FR-011, SC-005).
- [ ] INV-7 TENANT-ISOLATION: every link, challenge, DOB read/write, and guardian consent filters by
  `tenantId`; cross-org access sees nothing and never leaks the child's existence (Art. IV, FR-011, SC-005).
- [ ] INV-8 APPEND-ONLY-GUARDIAN-CONSENT: guardian consents are `consent_record` rows under the 009
  `lumen_block_mutation` trigger; a withdrawal is a new row, never an update (FR-004).
- [ ] INV-9 NO-RAW-PII-IN-LEDGER: guardian identity in `evidence` is one-way-hashed by `sanitizeEvidence`;
  cleartext guardian↔child linkage lives only in `guardian_link`; no DOB/PII appears in logs, ledger, or
  audit records (FR-004/FR-012).
- [ ] INV-10 ERASURE-PRESERVES-HISTORY: erasure scrubs DOB + guardian links (unreadable/pseudonymized) while
  100% of consent and audit history entries are preserved (D9, FR-010, SC-007).
