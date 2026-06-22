# Requirements Traceability Checklist: Verifiable Parental Consent + Age-Gating (023)

**Purpose**: Reverse-documentation — map every FR/SC in [spec.md](../spec.md) to its SHIPPED implementation + the safety-invariant test(s) that prove it. All items are **DONE** (feature 023 is merged to `main`).
**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md) · **Data model**: [data-model.md](../data-model.md) · **Contracts**: [contracts/](../contracts/)

Test files (all under `apps/api/test/`):

- `us1-minor-guardian-gate.spec.ts` — the core invariant (NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN) + version-pin + default-deny + adult-unaffected.
- `guardian-verification-immutability.spec.ts` — the DB state-guard (no revert / no clear / no delete).
- `consent-minor-tenant-isolation.spec.ts` — cross-org 404 + no cross-org gating.
- `consent-provenance.spec.ts` — provenance persist + evidence surface + legacy null + no-PII-in-audit.
- `consent-audit-coverage.spec.ts` (extended) — the four new `consent.*` actions registered + emitted.
- `consent-minor-helpers.ts` — the declare/start/complete + acceptWithProvenance harness.

---

## Functional Requirements

- [x] **FR-001** — Owner/Admin declares a subject's age band (+ optional DOB) per `(org, subjectKey)`, idempotently.
  - Shipped: `ConsentMinorService.declareSubjectAge` (upsert keyed by `@@unique([organizationId, subjectKey])`); `POST /orgs/:orgId/consent-subject-age` (`consent:manage`). DOB persisted to `SubjectAgeProfile.dateOfBirth` (minimized, never surfaced).
  - Proof: `consent-minor-tenant-isolation.spec.ts` ("declaring an age in org B is scoped to org B" — re-declare returns 200, scoped); `us1-minor-guardian-gate.spec.ts` (declare returns `isMinor`).

- [x] **FR-002** — A subject declared `UNDER_13` or `AGE_13_17` is treated as a minor.
  - Shipped: `MINOR_BANDS = {UNDER_13, AGE_13_17}` in `consent-minor.service.ts` derives `isMinor` server-side; `enum ConsentAgeBand`.
  - Proof: `us1-minor-guardian-gate.spec.ts` (`AGE_13_17`/`UNDER_13` ⇒ `isMinor:true` + blocked; `ADULT` ⇒ `isMinor:false` + unaffected).

- [x] **FR-003** — A minor's consent for a version is invalid (REQUIRED, default-deny) until a VERIFIED guardian ceremony exists for that EXACT version.
  - Shipped: `MinorConsentGate.isBlockedForMinor` (version-pinned `findFirst` on `(org, subjectKey, policyVersionId, status:'VERIFIED')`); enforced in `ConsentEvaluator.standingFor` (forces `'REQUIRED'`).
  - Proof: `us1-minor-guardian-gate.spec.ts` — **INVARIANT** (self-accept still blocked), **UNBLOCK** (VERIFIED unblocks), **VERSION-PINNED** (a VERIFIED ceremony for a different version does NOT unblock).

- [x] **FR-004** — The ceremony records a guardian acting-party (distinct from subject), a PII-free relationship + method/step; transitions PENDING→VERIFIED/REJECTED server-side.
  - Shipped: `GuardianConsentVerification` (`guardianActorType`/`guardianAccountId`/`guardianGuestId`/`guardianRelationship`/`method`); `startGuardianVerification` (PENDING) + `completeGuardianVerification` (VERIFIED/REJECTED, idempotent). `StartGuardianVerificationDto`/`CompleteGuardianVerificationDto`.
  - Proof: `us1-minor-guardian-gate.spec.ts` (start→PENDING 201, complete→VERIFIED 200, complete→REJECTED 200); `guardian-verification-immutability.spec.ts` ("a PENDING row may still legitimately advance to VERIFIED").

- [x] **FR-005** — A VERIFIED guardian verification is append-only at the DB level (no revert, no delete).
  - Shipped: `guardian_verification_immutable()` `BEFORE UPDATE OR DELETE` trigger in `migrations-extra/append_only.sql` (refuses DELETE, refuses revert-from-VERIFIED, refuses clearing `verifiedAt`).
  - Proof: `guardian-verification-immutability.spec.ts` — VERIFIED cannot revert to PENDING / to REJECTED; `verifiedAt` cannot be cleared; a VERIFIED row cannot be DELETEd (each `.rejects.toThrow`).

- [x] **FR-006** — The minor gate is enforced in the single `ConsentEvaluator` so every dependent gate (join/recording/file/template) + `getRequired` inherits it without consumer changes.
  - Shipped: `MinorConsentGate.isBlockedForMinor` called FIRST in `ConsentEvaluator.standingFor` (the one source of truth); no consumer module edited.
  - Proof: `us1-minor-guardian-gate.spec.ts` — the block manifests at BOTH `getRequired` (`allSatisfied:false`) AND the media-token mint (`403 CONSENT_REQUIRED`) from the same evaluator change.

- [x] **FR-007** — Every age declaration, ceremony start, verification, and minor-block emits a PII-free audit event through the hash-chained recorder.
  - Shipped: `consent.minor_flagged` (`declareSubjectAge`), `consent.guardian_verification_started` (`startGuardianVerification`), `consent.guardian_verified` (`completeGuardianVerification` on VERIFIED), `consent.minor_consent_blocked` (`JoinConsentGateAdapter.recordMinorBlockIfApplicable`). Builders in `audit/consent-events.ts`; auto-registered via `...CONSENT_ACTIONS`.
  - Proof: `consent-audit-coverage.spec.ts` (all four in `CONSENT_ACTIONS` + emitted on the flow).

- [x] **FR-008** — The accept captures presented locale + acknowledgment text/method onto the immutable record; null-safe for legacy rows; never leaks into audit payloads.
  - Shipped: additive `presentedLocale`/`acknowledgmentText`/`acknowledgmentMethod` on `ConsentRecord`; extended `AcceptConsentDto` → `ConsentSessionService.createRecord` (spread-when-defined); surfaced in `ConsentAcceptanceItemDto` (locale + method; text NOT surfaced) + CSV export.
  - Proof: `consent-provenance.spec.ts` — persists onto the record + surfaces locale/method in evidence; CSV `not.toContain(ACK_TEXT)`; `consent.accepted` audit `not.toContain(ACK_TEXT)`; a legacy accept shows all three `null`.

- [x] **FR-009** — All new surfaces are org-scoped, default-deny, tenant-isolated (foreign ids → 404).
  - Shipped: three `@OrgScoped` + `@RequirePermission('consent:manage')` endpoints over `TenantPrismaService`; foreign org/id → `NOT_FOUND` by construction.
  - Proof: `consent-minor-tenant-isolation.spec.ts` — org B → org A policy = 404; org B → org A verification = 404; own-org verify = 200.

- [x] **FR-010** — A subject with NO age profile is treated as non-minor (opt-in enforcement).
  - Shipped: `MinorConsentGate.isDeclaredMinor` returns `false` when no `SubjectAgeProfile` row; `isBlockedForMinor` short-circuits to `false`.
  - Proof: `us1-minor-guardian-gate.spec.ts` — **ADULT-UNAFFECTED** (no profile ⇒ `allSatisfied:true` + media `201`; explicit `ADULT` declaration ⇒ `isMinor:false` + unaffected).

---

## Success Criteria

- [x] **SC-001** — A declared minor with a self-ACCEPT is blocked at every gate until a VERIFIED version-pinned guardian ceremony exists.
  - Proof: `us1-minor-guardian-gate.spec.ts` (INVARIANT + UNBLOCK + VERSION-PINNED + DEFAULT-DENY).

- [x] **SC-002** — The adult/no-profile corpus (all 012 tests) stays green (no regression).
  - Proof: opt-in gate (`isDeclaredMinor` false ⇒ never blocked); `us1-minor-guardian-gate.spec.ts` ADULT-UNAFFECTED; the additive optional provenance columns keep `consent-provenance.spec.ts` legacy-null case green. The full 012 suite remains in the gate.

- [x] **SC-003** — A VERIFIED ceremony survives an UPDATE-revert and a DELETE (tamper-evident).
  - Proof: `guardian-verification-immutability.spec.ts` (all four `.rejects.toThrow` cases + the row unchanged after each).

- [x] **SC-004** — Provenance round-trips through the acceptances evidence export; no PII in audit.
  - Proof: `consent-provenance.spec.ts` (evidence list + CSV surface locale/method; CSV + `consent.accepted` never contain the ACK text).

- [x] **SC-005** — Cross-tenant minor/guardian data is invisible (404, indistinguishable from nonexistent).
  - Proof: `consent-minor-tenant-isolation.spec.ts` (foreign policy/verification → 404; org B profile independent of org A's same-`subjectKey` profile).

---

## Constitutional invariants (cross-cutting)

- [x] **Default-deny (Art. I)** — minor block is the safe default; only an affirmative minor declaration tightens the gate. (`MinorConsentGate.isBlockedForMinor`)
- [x] **DPDP s.9 (Art. IV)** — verifiable parental consent + age-gating shipped; data minimized (ageBand is the input, DOB optional + never audited; PII-free audit). (`consent-events.ts`, `consent-provenance.spec.ts`)
- [x] **Least privilege (Art. VI)** — reuses `consent:manage`/`consent:read`; Auditor read-only; no new permission. (`consent-admin.controller.ts`)
- [x] **Tenant isolation (Art. VII)** — every new row carries `organizationId`; admin plane on `TenantPrismaService`; gate filters by explicit org. (`consent-minor-tenant-isolation.spec.ts`)
- [x] **Append-only / state-guard (Art. VIII)** — `guardian_consent_verification` no-revert/no-delete trigger; `consent_record` stays append-only. (`guardian-verification-immutability.spec.ts`)
- [x] **Server-authoritative + idempotent (Art. X/XII)** — server-side version pinning + transitions; idempotent upsert/complete; `@@unique`→409. (`consent-minor.service.ts`)
- [x] **Tamper-evident audit (Art. XIV)** — four new actions through the unchanged hash-chained recorder; auto-registered via `...CONSENT_ACTIONS`; no secret/PII. (`consent-audit-coverage.spec.ts`)
- [x] **Reproducible migration (Art. XVI)** — one additive migration after 020 + the migrations-extra trigger (to_regclass guard).

## Notes

- The participant join surface returns the unified `CONSENT_REQUIRED` (403) for BOTH adult-missing-accept and minor-missing-guardian blocks (so clients branch on one code); the minor specificity is captured in the `consent.minor_consent_blocked` audit event (`reason: 'GUARDIAN_REQUIRED'`), not a distinct client-facing code. `CONSENT_GUARDIAN_REQUIRED` is declared in `error-codes.ts` for the gate semantics. See [contracts/errors.md](../contracts/errors.md).
- Deferred follow-ups (recorded, not dropped): F-A live `GuardianVerificationPort` identity-proofing (manual-attestation default ships now), F-B automated age from a verified gov ID, F-C admin SPA ceremony pages, F-D block-until-age-known strict-mode org toggle.
