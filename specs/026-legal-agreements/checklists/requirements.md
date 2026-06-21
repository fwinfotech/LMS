# Requirements Checklist: Versioned Legal Agreements & Trust Center (026)

**Purpose**: Trace every FR/SC in [spec.md](../spec.md) to its SHIPPED status and the safety-invariant test(s) that prove it. This is a reverse-documentation checklist — features 020–041 are already built + merged; every row below is **DONE / shipped**, grounded in the merged code under `apps/api/src/legal-agreements` and the tests in `apps/api/test`.

## Spec quality (Content / Completeness / Readiness)

- [x] No implementation details in the spec (behavior-only; seam references — the 009 trigger, the shared `AuditRecorder`, `TenantPrismaService`, "OpenAPI 3.1 contract" — are build-order obligations, the 012–025 convention).
- [x] Focused on user value (the procurement gate: "can we prove which version, by whom, and when, immutably?").
- [x] All mandatory sections completed (User Scenarios, Requirements FR-001…FR-011 + Key Entities, Success Criteria SC-001…SC-007, Edge Cases).
- [x] No `[NEEDS CLARIFICATION]` markers; requirements testable; success criteria measurable + technology-agnostic.
- [x] Acceptance scenarios + edge cases defined (future-dated effective version, foreign org → 404, Auditor read-only, signatory PII never audited).
- [x] Scope clearly bounded (OWNS org-level agreements/versions/acceptances + Trust Center; does NOT own 001 `TermsAcceptance`, 012 consent, the 009 chain/trigger mechanism, e-signature, the web/admin UI — descoped follow-ups F1–F3).

## Functional requirements → shipped + proof

| FR | Requirement (abridged) | Status | Shipped in | Proven by (loudly-named invariant) |
| --- | --- | --- | --- | --- |
| FR-001 | Typed (TOS/PRIVACY/DPA/OTHER), key-stable, org-scoped agreement; one per (org, key) | DONE | `LegalAgreement` model + `create()`; `@@unique([organizationId, key])` | `us1-…author-version.spec.ts` "authors an agreement + an immutable v1"; "INVARIANT: a duplicate key → 409 LEGAL_AGREEMENT_VERSION_CONFLICT (idempotent guard)" |
| FR-002 | Version immutable, monotonic, localized body (i18n key + per-locale), effective-from; never edited in place | DONE | `LegalAgreementVersion` model + `versionData()`; `@@unique([agreementId, version])` | `us1-…spec.ts` "publishes a strictly-greater v2; v1 is RETAINED (additive, never edited)"; "INVARIANT: there is NO mutating surface over a published version body (additive-only)" |
| FR-003 | Currently-effective = greatest version with effectiveFrom <= now | DONE | `currentlyEffective()` in `legal-agreement-admin.service.ts`; Trust-Center query `effectiveFrom: { lte: now }` | `trust-center.spec.ts` "INVARIANT: returns the currently-effective version (the latest effective, not a future one)" |
| FR-004 | Acceptance pins exact version + accepting account + optional signatory + timestamp + correlationId; append-only/DB-immutable | DONE | `accept()` writing `LegalAgreementAcceptance`; `@@map("legal_agreement_acceptance")` + 009 trigger | `us2-…accept.spec.ts` "INVARIANT: accepting the currently-effective version → an append-only acceptance pinned to it"; `legal-agreement-immutability.spec.ts` |
| FR-005 | A new effective version requires a fresh acceptance; the prior one is retained, never deleted | DONE | `accept()` (always inserts a new row pinned to the effective version) | `us2-…accept.spec.ts` "INVARIANT: a new effective version requires a FRESH acceptance (prior one retained, pinned to v1)" |
| FR-006 | Retire is idempotent; prior versions/acceptances retained forever | DONE | `retire()` (no-op when already RETIRED, no audit) | `us1-…spec.ts` "INVARIANT: retire is idempotent (a re-retire is a no-op); prior versions are retained" |
| FR-007 | Acceptances exportable (CSV/JSON), newest-first, org-scoped + PII-safe at audit | DONE | `acceptancesForExport()` + `legalAcceptancesToCsv()`; `GET …/acceptances/export?format=` | `legal-agreement-audit-coverage.spec.ts` (PII-free); export ordering `acceptedAt desc, id desc` |
| FR-008 | Public Trust-Center exposes only the currently-effective published agreements for one org | DONE | `LegalAgreementsPublicController.agreements()` (`@Public`, raw PRISMA, path orgId) | `trust-center.spec.ts` "INVARIANT: a RETIRED agreement is excluded"; "a future-only agreement … is excluded" |
| FR-009 | Author/version/retire/accept = Owner/Admin (MFA); reads = Owner/Admin/Auditor; Auditor read-only | DONE | `@RequirePermission('legal:manage' \| 'legal:read')`; `legal:manage` in `PRIVILEGED_PERMISSIONS` | `legal-agreement-admin-authz.spec.ts` "INVARIANT: an un-MFA'd Admin … → 403 MFA_ENROLLMENT_REQUIRED"; "an Auditor may GET … but is DENIED author/version/retire/accept (read-only)" |
| FR-010 | Every lifecycle event + acceptance emits through the shared audit recorder, hash-chained + PII-free | DONE | `LegalAgreementEvents.*` + `LEGAL_AGREEMENT_ACTIONS` + `AuditRecorder.KNOWN_ACTIONS` | `legal-agreement-audit-coverage.spec.ts` "INVARIANT: every legal.* lifecycle event is recorded, attributed, and PII-FREE" |
| FR-011 | All agreements/versions/acceptances org-scoped; cross-tenant impossible (404 for foreign ids) | DONE | `TenantPrismaService` (admin); path-scoped raw PRISMA (public) | `legal-agreement-tenant-isolation.spec.ts` (5 INVARIANTs: list isolation, GET → 404, foreign :orgId → 404, accept → 404, list/export → 404) |

## Success criteria → shipped + proof

| SC | Success criterion | Status | Proven by |
| --- | --- | --- | --- |
| SC-001 | An acceptance is provably append-only — a DB UPDATE/DELETE is refused | DONE | `legal-agreement-immutability.spec.ts` "INVARIANT: a direct UPDATE on legal_agreement_acceptance is REFUSED by the append-only trigger" + the DELETE twin |
| SC-002 | An acceptance unambiguously identifies the exact accepted version (version-pinned) | DONE | `us2-…accept.spec.ts` (acceptance carries the pinned `version`); `LegalAgreementAcceptanceItemDto.version` |
| SC-003 | A non-monotonic version publish is refused (409) | DONE | `us1-…author-version.spec.ts` "INVARIANT: a non-monotonic publish (<= latest) → 409 LEGAL_AGREEMENT_VERSION_CONFLICT" + "the initial version must be 1" |
| SC-004 | An Auditor (and any non-Owner/Admin) cannot mutate any agreement surface | DONE | `legal-agreement-admin-authz.spec.ts` (Auditor read-only; HOST → 403; HOST cannot even read) |
| SC-005 | Org B can never read/accept/export/audit org A's agreements (404) | DONE | `legal-agreement-tenant-isolation.spec.ts` (all five cross-org INVARIANTs → 404) |
| SC-006 | Every `legal.*` mutation is hash-chained and PII-free | DONE | `legal-agreement-audit-coverage.spec.ts` (no signer name/title or body in any payload; attributed, sequence assigned) |
| SC-007 | The Trust Center returns only currently-effective published agreements for the requested org | DONE | `legal-agreement-trust-center.spec.ts` (effective-only; RETIRED + future excluded; never leaks org B; unknown org → empty list) |

## Notes

- **Append-only is DB-enforced, not app-enforced** (the strongest guarantee for SC-001): `@@map("legal_agreement_acceptance")` binds the feature-009 `audit_append_only()` `BEFORE UPDATE/DELETE` triggers ([append_only.sql:402-422](../../../packages/database/prisma/migrations-extra/append_only.sql)). There is intentionally **no API mutating surface** over an acceptance.
- **PII discipline:** the optional `signerName` / `signerTitle` and the agreement `bodyI18nKey` / `bodyByLocale` live on the records as evidence but are structurally excluded from the typed audit constructors — `legal-agreement-audit-coverage.spec.ts` asserts a SECRET signer + SECRET body never appear in any `legal.*` payload.
- **Descoped follow-ups (tracked, not dropped):** F1 web/admin UI (agreement editor + Trust-Center page), F2 a join-time / action-time enforcement gate keyed on org acceptance standing (today acceptance is *recorded*, not enforced as a precondition), F3 a cross-org platform-default agreement library. The backend contract is ready for all three.
