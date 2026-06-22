# Phase 0 Research: Versioned Legal Agreements & Trust Center (026)

The key design decisions taken for feature 026, each with the rationale and the alternative rejected. Drawn from [plan.md](./plan.md) and the merged code under `apps/api/src/legal-agreements`. No `NEEDS CLARIFICATION` remains.

Conventions reused from the scaffold (so they are not rediscovered):

- The **consent (012) versioning + append-only pattern** is the source-of-truth template: a logical record → immutable versions → an append-only acceptance. Pattern files: `apps/api/src/consent/consent-admin.{service,controller}.ts`, `consent.module.ts`, `apps/api/src/audit/consent-events.ts`, the `consent_record` block in `migrations-extra/append_only.sql`.
- The **`@Public` content surface** precedent: `apps/api/src/branding/branding-public.controller.ts` (raw `PrismaClient`, org from the path).
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; the API `AuditRecorder.KNOWN_ACTIONS` allowlist must include the new registry or every emit throws "Unknown audit action".
- Authorization: global `AuthGuard` (resolves `request.actor`) → global `PermissionsGuard` (`@RequirePermission` against `ROLE_PERMISSIONS`; `@OrgScoped` binds `:orgId`; privileged → MFA gate). Default-deny: a non-`@Public` route with no permission metadata is 403.

---

## R1 — Reuse vs new module: a NEW sibling, not an extension

**Decision.** Implement a NEW module `apps/api/src/legal-agreements` ([legal-agreements.module.ts](../../apps/api/src/legal-agreements/legal-agreements.module.ts)) as a **sibling** of `consent` (012). It OWNS org-level legal agreements end to end (the logical agreement, its immutable versions, the append-only acceptance, the evidence export, and the public Trust Center). Its schema + service + controller mirror the consent versioning + append-only pattern 1:1. It imports ONLY `AuthModule` / `RbacModule` / `AuditModule` (all leaf/global), so it **extends no consumer and introduces no dependency cycle**, and is consumed by no other feature.

**Rationale.** Legal agreements answer a genuinely different question from the two existing acceptance mechanisms — *"has THIS ORGANIZATION, through an authorized signatory, formally accepted the EXACT version of the TOS/Privacy/DPA?"* (org-level, procurement) versus feature 001's per-account signup `TermsAcceptance` and feature 012's per-meeting/per-subject consent. A sibling reuses the proven, audited versioning + append-only mechanics without reshaping or coupling to either existing model.

**Alternative rejected.** Extending the consent module (or 001 `TermsAcceptance`) to also carry org-level agreements — rejected: it conflates three distinct trust records (account-signup, per-meeting consent, org-procurement) into one model, breaking the clean ownership boundaries and risking a regression in the untouched 001/012 surfaces.

---

## R2 — Two-plane controller split: request-scoped admin vs `@Public` Trust Center

**Decision.** Two controllers under one module:
- **Admin plane** — `LegalAgreementAdminController` (`@Controller('orgs/:orgId')`, [legal-agreement-admin.controller.ts](../../apps/api/src/legal-agreements/legal-agreement-admin.controller.ts)): `@OrgScoped()` + `@RequirePermission('legal:read' | 'legal:manage')`. Delegates to `LegalAgreementAdminService`, which is **request-scoped** by virtue of depending on `TenantPrismaService` (auto org-scoped at the data-access layer).
- **Public plane** — `LegalAgreementsPublicController` (`@Controller('trust-center')`, [legal-agreements-public.controller.ts](../../apps/api/src/legal-agreements/legal-agreements-public.controller.ts)): `@Public()`, no auth. It injects the **raw global `PrismaClient`** (`@Inject(PRISMA)`) and scopes EXPLICITLY by the path `:orgId`.

**Rationale (the request-scope trap).** A `@Public` route has **no actor and no membership**, so it MUST NOT inject the request-scoped `TenantPrismaService` (which derives the org from the actor's active membership) — doing so would throw or read the wrong org. The branding-public precedent is followed exactly: a public surface uses the raw client scoped by the path id, so a query can never read another org and an unknown org id simply yields an empty list (it never leaks existence).

**Alternative rejected.** A single controller for both planes, or injecting `TenantPrismaService` into the public path — rejected: it conflates an authenticated, membership-scoped plane with an anonymous, path-scoped plane and trips the request-scope trap.

---

## R3 — Default-deny authorization: `legal:read` / `legal:manage`, MFA-gated, Auditor read-only

**Decision.** Two new permissions in `@repo/shared/src/rbac.ts` ([rbac.ts:126-133](../../packages/shared/src/rbac.ts)):
- `legal:read` — view the catalog, a single agreement + its versions, and acceptance evidence (incl. export). Held by **Owner / Admin / Auditor**. Deliberately **NOT** in `MUTATING_PERMISSIONS` (the Auditor read-only invariant).
- `legal:manage` — author an agreement, publish a version, retire, and accept. Held by **Owner / Admin** only. Added to `MUTATING_PERMISSIONS` **and** `PRIVILEGED_PERMISSIONS` (MFA-gated, the `legalhold:manage` / `consent:manage` precedent).

Every admin route carries `@OrgScoped()` + `@RequirePermission(...)`; the existing `PermissionsGuard` does the rest. A non-permitted caller → **403 PERMISSION_DENIED**; an Admin without MFA invoking a `legal:manage` route → **403 MFA_ENROLLMENT_REQUIRED**.

**Rationale.** Reuses the single authorization model (Articles I/VI/XI). Authoring/versioning/retiring/accepting mutate org legal state and are trust-relevant evidentiary actions, so `legal:manage` is privileged exactly like the other privileged mutating rows. The Auditor-read-only guarantee is inherited for free — `legal:read` is never in `MUTATING_PERMISSIONS`, so a mutating call by an Auditor is denied by the unchanged guard.

**Alternative rejected.** A single `legal:*` permission, or making `legal:manage` non-privileged — rejected: it would either give Auditors mutating power or drop the MFA gate on the procurement-evidence mutation.

---

## R4 — Idempotency & version monotonicity (Article X/XII)

**Decision.** All operations are synchronous and idempotent; no scheduler is needed:
- **Create** requires `version.version === 1`, else **409 LEGAL_AGREEMENT_VERSION_CONFLICT**. A duplicate `(org, key)` is a caught `P2002` → 409.
- **Publish** requires the new version to be **strictly greater** than the current latest, else 409; the `@@unique([agreementId, version])` P2002 is a defence-in-depth fallback that also maps to 409 ([legal-agreement-admin.service.ts:116-168](../../apps/api/src/legal-agreements/legal-agreement-admin.service.ts)).
- **Retire** is an idempotent no-op when the agreement is already `RETIRED` (returns the detail, emits no audit) ([service:170-198](../../apps/api/src/legal-agreements/legal-agreement-admin.service.ts)).
- **Accept** pins to the currently-effective version (greatest version with `effectiveFrom <= now`); with **no** currently-effective version → 409. A re-acceptance of a new effective version is a fresh append-only row.

**Rationale.** Server-authoritative, idempotent state changes (Article X/XII) with deterministic conflict codes the client can branch on. Monotonicity is enforced in the service (a clear 409) AND at the DB (`@@unique`) so a race cannot create a duplicate version.

**Alternative rejected.** Soft-invalidating a prior acceptance when a new version becomes effective — rejected: an acceptance is append-only and version-pinned; current standing is *computed* (does a fresh acceptance of the currently-effective version exist?) rather than mutated, so the evidence trail is never edited.

---

## R5 — Append-only acceptance at the DB layer (the 009 trigger seam)

**Decision.** `LegalAgreementAcceptance` maps to the physical table `legal_agreement_acceptance` via `@@map`, so feature 009's `BEFORE UPDATE` / `BEFORE DELETE` trigger template (`audit_append_only()`) binds the moment the table exists. A feature-026 `to_regclass`-guarded `DO`-block at the tail of `migrations-extra/append_only.sql` ([append_only.sql:402-422](../../packages/database/prisma/migrations-extra/append_only.sql)) installs the two triggers (no-op until 026 creates the table). `LegalAgreement` (mutable status) and `LegalAgreementVersion` (new-row-only) are intentionally NOT triggered.

**Rationale.** Reuses the exact, proven append-only mechanism feature 009 owns (the `audit_event` / `consent_record` / `erasure_execution` precedent) instead of re-implementing immutability in application code — a raw SQL UPDATE/DELETE is refused at the database, which is the strongest possible guarantee (SC-001). The `@@map` to the unquoted lowercase identifier is required so the trigger's unquoted table name binds.

**Alternative rejected.** Enforcing append-only only in the service layer — rejected: it would not stop a direct DB UPDATE/DELETE and so could not satisfy SC-001's "provably append-only" outcome.

---

## R6 — Audit emission: typed PII-free constructors through the unchanged 009 recorder

**Decision.** Add `LEGAL_AGREEMENT_ACTIONS` (`legal.agreement_published`, `legal.version_published`, `legal.agreement_retired`, `legal.accepted`) to `@repo/shared/src/audit.ts` ([audit.ts:694-701](../../packages/shared/src/audit.ts)) and spread it into the `AuditEventInput.action` union; add typed constructors in `apps/api/src/audit/legal-agreement-events.ts` ([legal-agreement-events.ts](../../apps/api/src/audit/legal-agreement-events.ts)); spread `...LEGAL_AGREEMENT_ACTIONS` into `AuditRecorder.KNOWN_ACTIONS`. The constructor parameter shapes **structurally exclude** the agreement body and the signatory name/title — only `organizationId`, the acting account, ids, `key`, `agreementType`, and the pinned `version` are carried. Every event flows through the existing (unchanged) `AuditRecorder` (the live 009 hash-chained store).

**Rationale.** Article XIV + the consent acknowledgment-text precedent: every trust-relevant lifecycle event and acceptance is hash-chained, attributed, and PII-free. Making the constructor types unable to accept PII means a future caller cannot accidentally leak the signatory or body into the trail.

**Alternative rejected.** A separate legal-agreement audit table, or recording the signatory/body for "richer" evidence — rejected: 009 owns audit integrity (no parallel store), and the signatory/body are PII that belong on the immutable record, never in the hash-chained log.

---

## R7 — Localized agreement bodies (Article II)

**Decision.** A version's body is an i18n key (`bodyI18nKey`) plus optional per-locale org-authored overrides (`bodyByLocale: Json?`, shaped `{ "<locale>": "<body>" }`). The read DTOs and the Trust Center expose `bodyByLocale` as a validated `Record<string,string> | null` (a `bodyByLocaleView` guard drops non-string values). The Trust Center returns the currently-effective version's localizable body so a prospective buyer / data principal can read the org's TOS/Privacy/DPA in product.

**Rationale.** Niche-aware, accessible, localized content (Article II) — the i18n key is the base; the per-locale override lets an org author niche-specific wording without a code change. The JSON column is validated on read (not trusted) before it leaves the boundary.

**Alternative rejected.** Storing only a single plain-text body — rejected: it cannot satisfy the en + hi (and niche) localization requirement and forecloses per-locale overrides.

---

## R8 — Evidence export: org-scoped, newest-first, body-free CSV/JSON

**Decision.** Acceptances are exportable via `GET …/acceptances/export?format=json|csv` ([controller:169-195](../../apps/api/src/legal-agreements/legal-agreement-admin.controller.ts)). The service returns rows newest-first (`acceptedAt desc`, then `id desc`); the controller serializes JSON (`{ items }`) or a self-describing CSV via `legalAcceptancesToCsv` ([legal-agreement-export.ts](../../apps/api/src/legal-agreements/legal-agreement-export.ts)). The CSV header names the exact version, accepting account, optional signatory, and timestamp; the **agreement body is never included** (only its version). The route sets `cache-control: no-store` and is `legal:read` (read-only, Auditor-permitted).

**Rationale.** A compliance reviewer needs to prove *exactly which version the org accepted, by whom, and when* — the export is the procurement evidence artifact (the consent-export precedent). It is org-scoped at the service layer (via `TenantPrismaService`), so it can never carry cross-tenant or body data.

**Alternative rejected.** Including the full agreement body or signatory PII columns beyond name/title, or making export a `legal:manage` action — rejected: the version reference is sufficient evidence (the body is on the immutable version), and export is a read.

---

## R9 — Naming, error codes, and DTO/validation conventions

**Decision.** Reuse the repo conventions verbatim:
- Error codes added to `apps/api/src/common/error-codes.ts`: `LEGAL_AGREEMENT_VERSION_CONFLICT` (409), `LEGAL_AGREEMENT_NOT_FOUND` (404). Existing `PERMISSION_DENIED` (403), `MFA_ENROLLMENT_REQUIRED` (403), `VALIDATION_FAILED` (400) reused.
- Owned admin DTOs under the global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform) with explicit `@ApiProperty({ type: … })` (the no-decorator-metadata gotcha) — `dto/legal-agreement.dto.ts`, `dto/legal-agreement-evidence.dto.ts`.
- Routes: admin under `/orgs/{orgId}/legal-agreements/…` with `@OrgScoped` + `@RequirePermission`; the public surface under `/trust-center/{orgId}/agreements` with `@Public`.

**Rationale.** Consistency with 001–025 keeps the contract uniform, the gates green, and clients branching on a stable `code`.

**Alternative rejected.** A new error-shape or a non-`/orgs/{orgId}` admin route prefix — rejected: it breaks the established `@OrgScoped` mechanism and the client error contract.
