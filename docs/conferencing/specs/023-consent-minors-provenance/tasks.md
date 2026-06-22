# Tasks: 023 — Verifiable Parental Consent + Age-Gating

Layer order: schema → shared → domain → application → presentation → wire → tests.

## Schema
- [ ] T001 schema.prisma: add enums `ConsentAgeBand` (UNDER_13|AGE_13_17|ADULT|UNKNOWN), `GuardianVerificationStatus` (PENDING|VERIFIED|REJECTED); models `SubjectAgeProfile` (@@map subject_age_profile, @@unique([organizationId,subjectKey])), `GuardianConsentVerification` (@@map guardian_consent_verification, @@unique([organizationId,subjectKey,policyVersionId]), @@index([...,status])); back-relations on Organization. Add nullable `presentedLocale`/`acknowledgmentText`/`acknowledgmentMethod` to ConsentRecord.
- [ ] T002 `prisma migrate dev --name 023_consent_minors_provenance`; into the generated migration tail AND migrations-extra/append_only.sql add a `guardian_verification_immutable()` trigger (no DELETE; no revert-from-VERIFIED; verifiedAt never cleared — recording_immutable_integrity precedent, to_regclass guard). subject_age_profile = NO trigger (mutable upsert). Apply triggers to the test DB; `@repo/database build`.

## Shared kernel
- [ ] T003 packages/shared/src/audit.ts: extend CONSENT_ACTIONS with 'consent.minor_flagged','consent.guardian_verification_started','consent.guardian_verified','consent.minor_consent_blocked'. (KNOWN_ACTIONS auto-picks them up via ...CONSENT_ACTIONS — verify, no recorder edit.)

## Audit events
- [ ] T004 apps/api/src/audit/consent-events.ts: append 4 PII-free builders (minorFlagged, guardianVerificationStarted, guardianVerified, minorConsentBlocked) reusing consentEvent/actorFields/ConsentActor.

## Domain
- [ ] T005 apps/api/src/consent/minor-consent.gate.ts: singleton, raw @Inject(PRISMA); minorStatusFor / hasVerifiedGuardianConsent / minorGate(). Default no-profile ⇒ non-minor.
- [ ] T006 apps/api/src/consent/consent-evaluator.service.ts: inject MinorConsentGate; in standingFor() force 'REQUIRED' when minorGate → BLOCKED_MINOR_NO_GUARDIAN (pass organizationId through).

## Application
- [ ] T007 apps/api/src/consent/dto/consent-minor.dto.ts: DeclareSubjectAgeDto / StartGuardianVerificationDto / CompleteGuardianVerificationDto + read DTOs (explicit @ApiProperty type:).
- [ ] T008 apps/api/src/consent/consent-minor.service.ts: TenantPrismaService; declareSubjectAge (upsert + minor_flagged), startGuardianVerification (PENDING, P2002→409 GUARDIAN_VERIFICATION_CONFLICT + guardian_verification_started), completeGuardianVerification (VERIFIED/REJECTED idempotent + guardian_verified).
- [ ] T009 dto/consent-decision.dto.ts: AcceptConsentDto += optional presentedLocale/acknowledgmentText/acknowledgmentMethod. consent-session.controller.ts + consent-session.service.ts(createRecord/accept): thread provenance through (spread-when-defined).
- [ ] T010 consent-admin.service.ts toAcceptanceItem + dto/consent-evidence.dto.ts: surface presentedLocale + acknowledgmentMethod (list) / acknowledgmentText (export).
- [ ] T011 apps/api/src/common/error-codes.ts: add CONSENT_GUARDIAN_REQUIRED (403), GUARDIAN_VERIFICATION_CONFLICT (409).

## Presentation / wire
- [ ] T012 consent-admin.controller.ts: 3 @OrgScoped @RequirePermission('consent:manage') endpoints (consent-subject-age, consent-policies/:id/guardian-verifications, consent-guardian-verifications/:id/complete); inject ConsentMinorService.
- [ ] T013 consent.module.ts: providers += MinorConsentGate, ConsentMinorService; export MinorConsentGate. No new module imports.
- [ ] T014 `@repo/api openapi:emit` && `@repo/api-client generate`.

## Tests
- [ ] T015 apps/api/test/consent-minor-helpers.ts (declare/start/complete + acceptWithProvenance).
- [ ] T016 us1-minor-guardian-gate.spec.ts (NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN + version-pin + default-deny + adult-unaffected).
- [ ] T017 guardian-verification-immutability.spec.ts (no-revert / no-delete DB trigger).
- [ ] T018 consent-minor-tenant-isolation.spec.ts (cross-org 404 + no cross-org gating).
- [ ] T019 consent-provenance.spec.ts (persist + evidence surface + null-safe legacy + no audit PII).
- [ ] T020 consent-audit-coverage.spec.ts: extend for the 4 new actions.

## Follow-ups (recorded, NOT dropped)
- F-A GuardianVerificationPort adapter for real identity-proofing (manual-attestation default ships now).
- F-B automated age computation from a verified government ID.
- F-C admin SPA ceremony pages + i18n (en+hi keys ship; React surface later).
- F-D block-until-age-known strict-mode org toggle.