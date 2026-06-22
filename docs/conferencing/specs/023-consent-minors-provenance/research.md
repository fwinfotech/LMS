# Phase 0 Research: Verifiable Parental Consent + Age-Gating (023)

Every key design decision actually taken in the shipped slice is resolved here with a decision, rationale, and the alternative rejected. The spec's requirements (FR-001…FR-010) and the DPDP s.9 mandate are the input; these R-items are the concrete technical resolutions the plan, data-model, and contracts build on. No `NEEDS CLARIFICATION` remains.

Conventions reused from feature 012 (and the wider scaffold) so we do not rediscover them:

- The ONE `ConsentEvaluator` (`apps/api/src/consent/consent-evaluator.service.ts`) is the single source of truth all four gates (join 004 / recording 008 / file 010 / template 011) AND the participant `getRequired` read through. It is a SINGLETON over the raw global `PrismaClient` (org-scoped by explicit filter) so the public/meeting-keyed gates introduce no request-scope cycle. Default-deny: any ambiguity ⇒ blocked.
- `ConsentRecord` is APPEND-ONLY (the 009 `consent_record` trigger); the LATEST decision for `(org, subjectKey, policyVersionId)` governs (ACCEPT ⇒ satisfied; DECLINE/WITHDRAW/none ⇒ blocked). Decisions are version-pinned.
- The admin plane (`ConsentAdminController` / `ConsentAdminService`) is `@OrgScoped` over `TenantPrismaService` with `@RequirePermission('consent:read'|'consent:manage')`; a foreign `:orgId`/`:id` is `NOT_FOUND` by construction (tenant client scopes every read/write).
- Audit: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` spreads `...CONSENT_ACTIONS` so new actions auto-register. The recorder scrubs forbidden keys before the hash is computed.
- State-guarded append-only tables use a `BEFORE UPDATE OR DELETE` plpgsql trigger in `migrations-extra/append_only.sql` (the `recording_immutable_integrity` / `certificate_immutable_issuance` precedent), with a `to_regclass` guard so the script is a no-op until the table exists.

---

## R1 — Extend feature 012's ConsentModule, do NOT add a new module — resolves the reuse-vs-new-module decision

**Decision.** This is a thin, additive EXTENSION of the existing `ConsentModule`. The minor gate is enforced inside the single existing `ConsentEvaluator` so every consumer (join/recording/file/template + `getRequired`) inherits it with ZERO consumer-module edits. Two new providers are added to the existing `ConsentModule` (`MinorConsentGate`, `ConsentMinorService`); three new endpoints are added to the existing `ConsentAdminController`; three additive provenance columns go on the existing `ConsentRecord`. No new NestJS module, no new controller class.

**Rationale.** The spec's core ask (FR-006) is that the invariant be enforced in ONE place so every dependent gate inherits it. The 012 evaluator IS that one place. Adding a parallel module/controller would either duplicate the gate (drift risk) or require threading a new dependency into every consumer (build-order violation). Extending in place is the minimal, lowest-risk change and keeps the 012 acyclic split intact.

**Alternative rejected.** A standalone `MinorsModule` with its own controller + its own gate invoked by each consumer — rejected: it re-implements the gate, edits four consumer modules, and risks an inconsistent enforcement point.

---

## R2 — Enforce the invariant in `ConsentEvaluator.standingFor()`, FIRST, default-deny — resolves the single-enforcement-point + default-deny posture

**Decision.** The invariant NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN is enforced in the private `standingFor(org, subjectKey, policyVersionId)` of `ConsentEvaluator`. The `MinorConsentGate.isBlockedForMinor(...)` check runs **FIRST** — before reading the latest `ConsentRecord` — and returns `'REQUIRED'` when true. So even a subject whose own latest decision is ACCEPT is forced to `REQUIRED` if they are a declared minor with no VERIFIED guardian for that exact version. The gate is total (it holds even with no consent record at all).

**Rationale.** Running the minor check first makes the block unconditional on the subject's self-acceptance — exactly the DPDP s.9 requirement that a minor's self-consent is not valid. Returning `REQUIRED` (not throwing) keeps the existing standing semantics: `allSatisfied` becomes false, `unacceptedVersionIds` lists the blocked versions, and every downstream gate already treats `REQUIRED` as "blocked" (the join gate returns `403 CONSENT_REQUIRED` and records `consent.join_denied`). Default-deny: a `PENDING`/`REJECTED`/missing ceremony all leave the block in place.

**Alternative rejected.** Checking the record first and only minor-gating an otherwise-ACCEPTED subject — rejected: it would let a minor with no record slip through differently from one with a record; the first-check approach is uniformly total. Throwing a guardian-specific exception from the evaluator — rejected: it would couple the shared evaluator to one error shape and bypass the existing `REQUIRED` plumbing every consumer already understands.

---

## R3 — `MinorConsentGate` as a SINGLETON over raw PRISMA — resolves the request-scope discipline / cycle-break

**Decision.** `MinorConsentGate` (`apps/api/src/consent/minor-consent.gate.ts`) is a `@Injectable()` SINGLETON that injects ONLY the raw global `PrismaClient` (`@Inject(PRISMA)`) and scopes every read by an explicit `organizationId`. The `ConsentEvaluator` (also a singleton over raw PRISMA) injects it directly.

**Rationale.** The `ConsentEvaluator` is a singleton; injecting a `Scope.REQUEST` service into it would poison the evaluator AND the four singleton gate adapters that depend on it. The gate must therefore match the evaluator's shape — singleton + raw PRISMA + explicit org filter (the `ConsentEvaluator`/`ConsentRequirementResolver` precedent). The gate imports nothing from consumer modules, so it is acyclic.

**Alternative rejected.** A request-scoped gate over `TenantPrismaService` — rejected: it would contaminate the singleton evaluator's scope. Auto tenant-scoping is unnecessary here because the gate is a pure read keyed by ids the evaluator already holds and always filters by the passed `organizationId`.

---

## R4 — Split the admin write-plane onto `ConsentMinorService` over `TenantPrismaService` — resolves the read/write scope split

**Decision.** The admin ceremony plane (`declareSubjectAge`, `startGuardianVerification`, `completeGuardianVerification`) lives in a SEPARATE `ConsentMinorService` (`apps/api/src/consent/consent-minor.service.ts`) that uses the request-scoped `TenantPrismaService` (the `ConsentAdminService` precedent), reached ONLY via the request-scoped `ConsentAdminController`. The singleton `MinorConsentGate` handles only the hot-path reads.

**Rationale.** The admin write path is always inside a request scope, so it MAY (and should) use `TenantPrismaService` for automatic tenant-scoping at the data-access layer (a foreign org/id becomes `NOT_FOUND` by construction — no manual org filter to forget). Keeping it separate from the singleton gate means no cross-contamination of scopes. This is the same read-singleton / write-tenant-client split 012 already uses (`ConsentEvaluator` vs `ConsentAdminService`).

**Alternative rejected.** Putting the writes on the singleton gate with manual org filters — rejected: it loses the tenant-client safety net and conflates the hot read path with the audited admin path.

---

## R5 — The `GuardianVerificationPort` adapter seam (deferred live identity-proofing) — resolves the mock/manual-attestation boundary

**Decision.** Real guardian identity-proofing is NOT implemented in this slice; it is a recorded follow-up (F-A). The shipped ceremony ships with a manual-attestation default: the guardian acting-party + a PII-free `method` label (e.g. `MANUAL_ATTESTATION`) + the server-side `PENDING → VERIFIED|REJECTED` transition driven by an Owner/Admin. The `method`/`guardianRelationship` columns and the actor-party shape are the seam a live `GuardianVerificationPort` adapter attaches behind later, with no interface change.

**Rationale.** The LiveKit/Razorpay mock-adapter precedent: ship the durable data shape + the manual workflow now (which fully satisfies the s.9 verifiable-consent ceremony for the MVP) and swap a live ID-verification adapter later without a schema or contract change. DOB is captured as optional minimized evidence — the enforcement input remains the declared `ageBand` (F-B).

**Alternative rejected.** Building a live ID-verification integration now — rejected as scope creep; the manual-attestation ceremony is sufficient for the slice and the seam keeps the upgrade non-breaking.

---

## R6 — Idempotency + invalid-transition mechanism — resolves the server-authoritative, safe-retry posture (Article X/XII)

**Decision.** Three idempotency/transition mechanisms, all server-side:
- **Age declaration:** an `upsert` keyed by `@@unique([organizationId, subjectKey])` — re-declaring is an idempotent overwrite (no duplicate rows).
- **Ceremony start:** an `INSERT` guarded by `@@unique([organizationId, subjectKey, policyVersionId])`; a duplicate active ceremony hits `P2002`, caught and mapped to `409 GUARDIAN_VERIFICATION_CONFLICT`.
- **Ceremony complete:** re-completing to the SAME status is a no-op (returns the current row); a revert of a `VERIFIED` row is refused at the application layer (`409 GUARDIAN_VERIFICATION_CONFLICT`) with the DB state-guard trigger as the hard backstop.
The ceremony is version-pinned to the policy's `currentlyEffectiveVersion` resolved server-side at start time (no client-asserted version).

**Rationale.** Article XII (idempotency, never silently coerce an invalid transition): the unique constraints make retries converge; an invalid transition surfaces an explicit `409`, never a coerced state. Server-side version pinning means a stale/forged version cannot unblock the effective one. No `@Cron` is needed — there is no time-bucketed work — consistent with 012.

**Alternative rejected.** Client-supplied `policyVersionId` for the ceremony — rejected: a client could pin to a non-effective version; the server resolves the effective version. Allowing a `VERIFIED → PENDING` revert "for corrections" — rejected by FR-005 (append-only); a correction is a fresh ceremony for a new version.

---

## R7 — Append-only + state-guarded `GuardianConsentVerification` (no encryption-at-rest needed) — resolves tamper-evidence (FR-005)

**Decision.** A `BEFORE UPDATE OR DELETE` plpgsql trigger (`guardian_verification_immutable()` in `migrations-extra/append_only.sql`) refuses: any `DELETE`; any move of `status` away from `VERIFIED`; any clearing of `verifiedAt`. `subject_age_profile` is intentionally mutable (no trigger). No column in this feature is a secret, so **no encryption-at-rest** is introduced — the data is PII-free labels (relationship, method) plus ids; the one sensitive optional field (`dateOfBirth`) is plain minimized evidence, never audited.

**Rationale.** The `recording_immutable_integrity` / `certificate_immutable_issuance` precedent: a DB-level state-guard makes the lawful record of the guardian act tamper-evident even against a direct SQL `UPDATE`/`DELETE` (the immutability spec proves a `VERIFIED` row cannot be reverted to `PENDING`/`REJECTED`, its `verifiedAt` cannot be cleared, and it cannot be deleted). Encryption-at-rest is unnecessary because there are no reproducible secrets and the sensitive optional DOB is minimized and never surfaced/audited.

**Alternative rejected.** Application-only immutability (no DB trigger) — rejected: a direct DB write or a future code path could revert a verified ceremony; the trigger is the hard backstop. A soft-delete tombstone column — rejected: the row must never be deletable at all (the lawful record must survive).

---

## R8 — Acknowledgment provenance: additive nullable columns, PII-segregated — resolves stronger evidence (FR-008)

**Decision.** Three additive nullable columns (`presentedLocale`, `acknowledgmentText`, `acknowledgmentMethod`) on the immutable `ConsentRecord`, captured at accept from additive optional `AcceptConsentDto` fields and spread-when-defined onto the record. The acceptances list/item view surfaces `presentedLocale` + `acknowledgmentMethod`; the CSV export adds the same two columns. The raw `acknowledgmentText` is retained on the record for evidence but is NEVER surfaced in the list view AND NEVER copied into an audit payload.

**Rationale.** DPDP s.6 stronger evidence of exactly what was affirmed, in which locale, by which method — captured onto the already-immutable record (covered by the existing 009 trigger, no trigger change). Nullable/optional keeps the entire 012 adult corpus and legacy rows backward-compatible (legacy rows show `null`). Segregating `acknowledgmentText` (record-only, never audited, never in the list) honors data minimization — the audit trail records the fact of acceptance, not the verbatim text.

**Alternative rejected.** Putting the acknowledgment text into the audit `newValue` for completeness — rejected: it would leak potentially-identifying free text into the hash-chained log (the provenance spec asserts it never appears there). Making the columns non-nullable with a default — rejected: it would force a backfill and break the legacy-null backward-compatibility guarantee.

---

## R9 — Audit emission for every minor/guardian action, PII-free — resolves Article XIV / FR-007

**Decision.** Four new PII-FREE actions are added to `CONSENT_ACTIONS` in `@repo/shared/src/audit.ts` (auto-registered via `...CONSENT_ACTIONS` in `KNOWN_ACTIONS` — no recorder edit) with four typed builders in `apps/api/src/audit/consent-events.ts`:
- `consent.minor_flagged` (target `SubjectAgeProfile`; `newValue` = `subjectKey`/`ageBand`/`isMinor` — NEVER the DOB) — emitted by `declareSubjectAge`.
- `consent.guardian_verification_started` (target `GuardianConsentVerification`; `newValue` = `subjectKey`/`policyId`/`version`/`relationship`) — emitted by `startGuardianVerification`.
- `consent.guardian_verified` (target `GuardianConsentVerification`; `newValue` = `subjectKey`/`policyId`/`version`/`method`) — emitted by `completeGuardianVerification` only on a `VERIFIED` outcome.
- `consent.minor_consent_blocked` (target `Meeting`; `newValue` = `subjectKey`/`blockedPolicyVersionIds`/`reason: 'GUARDIAN_REQUIRED'`) — emitted by the join gate (`JoinConsentGateAdapter.recordMinorBlockIfApplicable`) when a declared minor is blocked at join on ≥1 unaccepted version (in addition to the media layer's `consent.join_denied`).

**Rationale.** Article XIV + FR-007: every trust-relevant minor/guardian action goes to the 009 hash-chained log through the established recorder; no parallel store; no secret/PII (DOB, name, acknowledgment text) in any payload. The block is recorded at the join point — the place where enforcement actually denies access — so the lawful record shows both the fact of the minor block and the missing-guardian reason.

**Alternative rejected.** A separate minors audit table — rejected (no parallel audit store; 009 owns integrity). Recording the DOB or guardian name for "completeness" — rejected: PII-minimization; only facts/refs/labels are recorded.

---

## R10 — Opt-in enforcement: no profile ⇒ adult — resolves the no-regression posture (FR-010)

**Decision.** A subject with NO `SubjectAgeProfile` row is treated as a NON-minor: `MinorConsentGate.isDeclaredMinor` returns `false` and `isBlockedForMinor` returns `false` immediately. Only an affirmatively-declared minor band (`UNDER_13`/`AGE_13_17`) gates; `ADULT`/`UNKNOWN` are non-minor.

**Rationale.** Opt-in enforcement keeps the entire existing adult consent corpus (every 012 test) green — the gate tightens (never loosens) and only for subjects an org has explicitly flagged (SC-002). A strict block-until-age-known org toggle is a recorded follow-up (F-D).

**Alternative rejected.** A global block-until-age-known default — rejected: it would block every adult in the 012 corpus by default (mass regression); the opt-in slice is the safe, additive step, with strict mode deferred.

---

## R11 — Reuse `consent:manage` / `consent:read`, no new permission pair — resolves least-privilege (Article VI)

**Decision.** All three new admin endpoints reuse `@RequirePermission('consent:manage')` (Owner/Admin, MFA-gated, mutating + privileged). No `consent:read` endpoint is added in this slice (the ceremony surface is write-only here; the acceptances read surface that gains provenance is the existing `consent:read` endpoint). No new permission is introduced. Auditor stays read-only (no `consent:manage` ⇒ a ceremony call is denied by the unchanged `PermissionsGuard`).

**Rationale.** Article VI: the ceremony is a privileged mutating action equivalent to authoring/withdrawing consent, so it maps to the existing `consent:manage`. Reusing the matrix means no parallel authorization code and the Auditor-read-only invariant carries through for free.

**Alternative rejected.** A dedicated `consent:minors:manage` permission — rejected: it fragments the matrix for no benefit; the existing `consent:manage` already gates exactly the right roles. Putting the ceremony under `consent:read` — rejected: it is a mutating, trust-relevant action.

---

## R12 — Error codes + DTO/validation conventions — resolves the contract conventions

**Decision.** Two new error codes in `apps/api/src/common/error-codes.ts`: `CONSENT_GUARDIAN_REQUIRED` (403 — a declared minor blocked until a VERIFIED ceremony; available to the gate) and `GUARDIAN_VERIFICATION_CONFLICT` (409 — duplicate active ceremony / invalid transition). Reused: `CONSENT_REQUIRED` (403 — the join gate's existing minor-or-adult block), `CONSENT_POLICY_NOT_FOUND` (404 — unknown/foreign policy or verification, tenant-indistinguishable), `CONSENT_VERSION_CONFLICT` (409 — no currently-effective version to verify against), `VALIDATION_FAILED` (422 — bad subject discriminator). Owned endpoints use class-validator DTOs under the global `ValidationPipe` (whitelist + forbidNonWhitelisted) with explicit `@ApiProperty({ type: … })` (the no-decorator-metadata gotcha); no Zod (no external payloads — all DTO-validated). Routes are `@OrgScoped` under `/orgs/:orgId/...`.

**Rationale.** Consistency with 001–022 keeps the contract uniform and the gates green; the join block surfaces the EXISTING `CONSENT_REQUIRED` (the media layer's code) so consumers branch on one code regardless of whether the block is adult-missing-accept or minor-missing-guardian — the minor specificity lives in the audit trail (`consent.minor_consent_blocked`), not a new client-facing code.

**Alternative rejected.** A distinct client-facing `CONSENT_GUARDIAN_REQUIRED` returned from the join gate — rejected in the shipped behavior: the join gate returns `CONSENT_REQUIRED` (so clients see one block code), and the minor-specificity is captured in audit; `CONSENT_GUARDIAN_REQUIRED` is declared for the ceremony/gate semantics but the participant join surface keeps the unified `CONSENT_REQUIRED`.
