# Implementation Plan: 023 — Verifiable Parental Consent + Age-Gating

**Branch**: `023-consent-minors-provenance` | **Spec**: ./spec.md

## Summary
A thin, additive EXTENSION of feature 012's `ConsentModule`. The single `ConsentEvaluator` (the source of truth for join 004 / recording 008 / files 010 / templates 011 + the participant getRequired) gains a minor age-gate so the invariant NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN is enforced in ONE place and inherited everywhere with zero consumer-module edits. New append-only `SubjectAgeProfile` (mutable-by-upsert) + `GuardianConsentVerification` (state-guarded) tables, additive consent_record provenance columns, an admin ceremony service/endpoints on the existing ConsentAdminController, and 4 new PII-free consent.* audit actions.

## Technical Context
TypeScript 5.9 strict, ESM, NestJS 11, Prisma 7.8 (`@prisma/adapter-pg`), Postgres 17. class-validator DTOs + explicit @ApiProperty type:. Vitest (unplugin-swc). No `any`, no console.*. Additive migration only.

## Constitution Check (GATE — PASS, no exceptions)
- I Security by Default: minor gate is default-deny — a minor with no verified guardian is BLOCKED; opt-in age declaration is the only widening, and it tightens (never loosens) the gate.
- IV Compliance (DPDP s.9): verifiable parental consent + age-gating is the literal s.9 requirement; data minimized (ageBand is the enforcement input, DOB optional; PII-free audit).
- VI Least Privilege: reuses consent:manage (Owner/Admin, MFA, mutating+privileged) + consent:read; Auditor stays read-only.
- VII Multi-Tenant Isolation: every new row carries organizationId; all reads org-scoped; foreign ids → 404.
- VIII Privacy & Consent / append-only: guardian verification is state-guarded (no revert/delete); consent_record stays append-only; the lawful record of the minor block + guardian act survives.
- X Server-Authoritative Scheduling: the ceremony transition is server-side + idempotent (@@unique + P2002→409); no @Cron needed (no time-bucketed work), consistent with 012.
- XIV Tamper-Evident Audit: 4 new actions through the unchanged hash-chained recorder; KNOWN_ACTIONS spreads CONSENT_ACTIONS so they auto-register; no secret/PII in payloads.
- XI/XIX Contract-First + Generated Clients: new DTOs in the one OpenAPI contract; regen the api-client.
- XV Tests Mandatory: invariant + tenant + immutability + provenance + audit-coverage suites.
- XVI Reproducible Migrations: one additive migration after 020.
- XVII Type Safety: strict, explicit @ApiProperty type:, Zod not needed (no external payloads — all DTO-validated).

## Architecture & Seams
- **MinorConsentGate** (NEW singleton, raw @Inject(PRISMA) — the ConsentEvaluator/ConsentRequirementResolver precedent): `minorStatusFor`, `hasVerifiedGuardianConsent`, `minorGate(org, subjectKey, versionId)`. Imports nothing from consumers → acyclic, no request-scope trap. The evaluator injects it and calls it in `standingFor()` to force REQUIRED for an unverified minor.
- **ConsentMinorService** (NEW, TenantPrismaService — the ConsentAdminService precedent, request-scoped admin path only): declareSubjectAge / startGuardianVerification / completeGuardianVerification; audited.
- **Provenance**: ConsentSessionService.createRecord persists the 3 additive fields from the extended AcceptConsentDto; surfaced via ConsentAdminService.toAcceptanceItem + the evidence DTO.
- **Audit**: 4 builders appended to consent-events.ts; 4 strings added to CONSENT_ACTIONS (auto-registered in KNOWN_ACTIONS).
- **DB**: 2 new models + 2 enums; 3 additive nullable consent_record columns; a guardian_verification_immutable() state-guard trigger (recording_immutable_integrity precedent) in append_only.sql + the generated migration tail.

## Request-scope & cycle analysis (explicit)
- ConsentEvaluator is a SINGLETON; injecting a Scope.REQUEST service would poison it and the four singleton gate adapters → MinorConsentGate MUST be a singleton with raw PRISMA. CONFIRMED safe.
- ConsentMinorService is only reached via the request-scoped admin controller, so it MAY use TenantPrismaService (like ConsentAdminService). No cross-contamination.
- No new module imports into ConsentModule → no cycle (the 012 acyclic split is preserved).

## Test Strategy
Integration (fresh org per test): us1-minor-guardian-gate (invariant + version-pin + default-deny + adult-unaffected), consent-provenance, guardian-verification-immutability (DB trigger), consent-minor-tenant-isolation, consent-audit-coverage extension. Triggers applied to the test DB after migrate.

## Gate
pnpm --filter @repo/database migrate:dev → apply append_only triggers to test DB → @repo/database build → @repo/api openapi:emit → @repo/api-client generate → pnpm -r typecheck && lint && build && test.