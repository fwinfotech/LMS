# Phase 1 — Data Model: Versioned Legal Agreements & Trust Center (026)

All changes are **additive** to `packages/database/prisma/schema.prisma` (appended at the tail, [schema.prisma:4846-4965](../../packages/database/prisma/schema.prisma)). **No existing model is altered** except `Organization`, which gains three additive back-relations ([schema.prisma:283-285](../../packages/database/prisma/schema.prisma)). One versioned migration (`026_legal_agreements`). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade` for org-owned records), `@@index([organizationId, …])`, `createdAt`/`updatedAt`.

**Reuse decision (sibling, not extension).** This feature is a 1:1 **sibling** of feature 012 (consent): it mirrors the consent **versioning + append-only** pattern (a logical record → immutable versions → an append-only acceptance). It is DISTINCT from — and leaves untouched — feature 001's per-account `TermsAcceptance` (signup terms) and feature 012's per-meeting/per-subject consent.

**Tenant scoping rule (Article VII).** Every owned model carries `organizationId`. The admin plane reads/writes ONLY through the request-scoped `TenantPrismaService` (auto org-scoped at the data-access layer); the `@Public` Trust-Center plane uses the raw global `PrismaClient` scoped EXPLICITLY by the path `:orgId` (it has no actor/membership — the branding-public precedent). A foreign org id on any admin surface → **404** (indistinguishable from nonexistent).

**Append-only rule (Article VIII / XIV).** `LegalAgreementAcceptance` is **DB-immutable**: the feature-009 BEFORE-UPDATE / BEFORE-DELETE trigger (`audit_append_only()`) binds to its physical table `legal_agreement_acceptance` the moment it exists. A re-acceptance (of a new effective version) is a **new row**; a prior acceptance is retained, never edited or deleted. `LegalAgreement` (mutable status flip on retire) and `LegalAgreementVersion` (immutable-by-convention, never edited in place but no DB trigger) are INTENTIONALLY left without a trigger.

**PII rule (Article XIII / XIV).** The optional signatory `signerName` / `signerTitle` and the agreement body (`bodyI18nKey` / `bodyByLocale`) live on the records as evidence but are **NEVER copied into an audit payload** — audit carries facts/ids/key/type/version only.

---

## 1. Enums (additive)

```prisma
/// Feature 026 — the type of a legal agreement (FR-001). TOS = Terms of Service,
/// PRIVACY = Privacy Policy, DPA = Data Processing Agreement, OTHER = any other.
enum LegalAgreementType {
  TOS
  PRIVACY
  DPA
  OTHER
}

/// Feature 026 — the lifecycle status of a logical agreement (FR-006). ACTIVE =
/// offered for new acceptance; RETIRED = no longer offered (prior versions +
/// acceptances are retained forever for evidence). A retire is idempotent.
enum LegalAgreementStatus {
  ACTIVE
  RETIRED
}
```

---

## 2. `LegalAgreement` — the logical, org-scoped, typed agreement (FR-001; US1)

```prisma
model LegalAgreement {
  id             String @id @default(uuid())
  organizationId String                       // tenant boundary (FR-001/FR-011)
  /// The stable logical key (unique per org). Trust-Center + acceptance surfaces
  /// resolve an agreement by this key OR id.
  key            String
  agreementType  LegalAgreementType           // TOS | PRIVACY | DPA | OTHER (FR-001)
  name           String                       // display name
  description    String?                      // optional admin description
  status         LegalAgreementStatus @default(ACTIVE)  // ACTIVE | RETIRED (FR-006)
  createdByAccountId String                   // attribution — the authoring Owner/Admin
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  organization Organization              @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  versions     LegalAgreementVersion[]
  acceptances  LegalAgreementAcceptance[]

  @@unique([organizationId, key])                       // one logical agreement per (org, key)
  @@index([organizationId, status])                     // the org catalog (active first)
  @@index([organizationId, agreementType, status])      // per-type resolution (Trust Center)
}
```

- **Role:** the logical container. MUTABLE — its `status` flips ACTIVE → RETIRED on retire (idempotent: a re-retire is a no-op, no audit). Its body never lives on this row — only on the immutable child versions.
- **Tenant field:** `organizationId`. **Append-only:** no (mutable status; no DB trigger).
- **Key invariant:** `@@unique([organizationId, key])` — re-authoring the same key is a caught `P2002` → **409 LEGAL_AGREEMENT_VERSION_CONFLICT** (the idempotency guard, Article XII). A foreign org id → **404 LEGAL_AGREEMENT_NOT_FOUND**.

---

## 3. `LegalAgreementVersion` — the immutable published version (FR-002/FR-003; US1)

```prisma
model LegalAgreementVersion {
  id             String @id @default(uuid())
  organizationId String                       // denormalized for tenant scoping + the effective-version query
  agreementId    String                       // the logical LegalAgreement (FR-002)
  version        Int                          // monotonic per agreement; strictly increasing (FR-002)
  effectiveFrom  DateTime                     // when this version becomes governing (FR-003; may be future-dated)
  /// Localized agreement body (FR-002/Article II). bodyI18nKey is the base body;
  /// bodyByLocale carries optional org-authored per-locale overrides. NEVER audited.
  bodyI18nKey    String
  bodyByLocale   Json?                        // { "<locale>": "<org body>" } | null
  publishedByAccountId String                 // attribution — the publishing Owner/Admin
  createdAt      DateTime @default(now())

  organization Organization              @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  agreement    LegalAgreement            @relation(fields: [agreementId], references: [id], onDelete: Cascade)
  acceptances  LegalAgreementAcceptance[]

  @@unique([agreementId, version])                              // one row per (agreement, version)
  @@index([organizationId, agreementId, effectiveFrom])         // currently-effective lookup
  @@index([agreementId, version])                               // version-pinned acceptance joins
}
```

- **Role:** an IMMUTABLE published version. Retained forever for evidence; never edited in place (a new version is a new row, never an edit — there is no mutating-version-body surface). The thing an acceptance pins to.
- **Tenant field:** `organizationId` (denormalized). **Append-only:** immutable-by-convention (no DB trigger; the application never updates a version row).
- **Key invariants:**
  - **Monotonic version (FR-002):** the initial version on create MUST be `1`; a publish MUST be **strictly greater** than the current latest, else **409 LEGAL_AGREEMENT_VERSION_CONFLICT** (checked in the service AND backed by the `@@unique([agreementId, version])` P2002 fallback).
  - **Currently-effective version (FR-003):** the **greatest** `version` whose `effectiveFrom <= now`. A future-dated version does not govern until its `effectiveFrom` passes.

---

## 4. `LegalAgreementAcceptance` — the append-only, version-pinned procurement gate (FR-004/FR-005; US2)

```prisma
model LegalAgreementAcceptance {
  id                 String @id @default(uuid())
  organizationId     String                   // tenant boundary (FR-011)
  agreementId        String                   // the logical LegalAgreement (denormalized for evidence queries)
  agreementVersionId String                   // the EXACT version this acceptance pins to (FR-004)
  acceptedByAccountId String                  // attribution — the accepting Owner/Admin (the signatory's account)
  /// OPTIONAL signatory name/title captured as stronger evidence. PII — retained
  /// on the record but NEVER copied into an audit payload.
  signerName         String?
  signerTitle        String?
  acceptedAt         DateTime @default(now()) // the acceptance timestamp (FR-004)
  correlationId      String                   // Article XIII; flows from x-correlation-id
  createdAt          DateTime @default(now())

  organization     Organization          @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  agreement        LegalAgreement        @relation(fields: [agreementId], references: [id])
  agreementVersion LegalAgreementVersion @relation(fields: [agreementVersionId], references: [id])

  @@index([organizationId, agreementId, acceptedAt(sort: Desc)])         // "which version, by whom, when" (newest-first)
  @@index([organizationId, agreementVersionId, acceptedAt(sort: Desc)])
  @@map("legal_agreement_acceptance")   // MUST match the 009 trigger's unquoted identifier
}
```

- **Role:** the IMMUTABLE record of the org's acceptance of an EXACT version — the procurement evidence. Version-pinned via `agreementVersionId` (an auditor can tell v1 from v2). A re-acceptance of a new effective version is a **new** row (FR-005).
- **Tenant field:** `organizationId`. **Append-only:** **YES — DB-enforced.** The `@@map("legal_agreement_acceptance")` makes the physical table name match the unquoted identifier the feature-009 trigger binds to; `BEFORE UPDATE` and `BEFORE DELETE` both call `audit_append_only()`, which RAISEs — so a raw UPDATE/DELETE is **refused** (SC-001).
- **Key invariants:**
  - **Version-pinned (SC-002):** the acceptance always references one exact `agreementVersionId`.
  - **Append-only (SC-001):** any UPDATE/DELETE at the DB layer is refused; a change is a new record.
  - An accept resolves the **currently-effective** version at accept time; with **no** currently-effective version → **409** (no future-dated/uneffective version can be accepted).

---

## 5. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  legalAgreements              LegalAgreement[]
  legalAgreementVersions       LegalAgreementVersion[]
  legalAgreementAcceptances    LegalAgreementAcceptance[]
}
```

No other existing model is touched.

---

## 6. Append-only enforcement (feature-009 trigger binding)

A feature-026 `DO`-block at the END of `migrations-extra/append_only.sql` ([append_only.sql:402-422](../../packages/database/prisma/migrations-extra/append_only.sql)), pasted into the generated `migration.sql` tail (the 012/020 precedent). It is a **no-op until 026 has created the table** (a `to_regclass('public.legal_agreement_acceptance')` guard) and binds thereafter:

```sql
DO $$
BEGIN
  IF to_regclass('public.legal_agreement_acceptance') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS legal_agreement_acceptance_no_update ON legal_agreement_acceptance';
    EXECUTE 'CREATE TRIGGER legal_agreement_acceptance_no_update BEFORE UPDATE ON legal_agreement_acceptance
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS legal_agreement_acceptance_no_delete ON legal_agreement_acceptance';
    EXECUTE 'CREATE TRIGGER legal_agreement_acceptance_no_delete BEFORE DELETE ON legal_agreement_acceptance
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
```

The trigger reuses the established `audit_append_only()` function (the `audit_event` / `consent_record` / `erasure_execution` template). `LegalAgreement` and `LegalAgreementVersion` are deliberately NOT triggered (mutable status flip / new-row-only versioning).

---

## 7. Migration & constraints

- One additive migration `packages/database/prisma/migrations/<ts>_026_legal_agreements/` adding the two enums + three models + the three `Organization` back-relations, with the feature-026 `DO`-block pasted into its `migration.sql` tail.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 026_legal_agreements`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
- Shared additions consumed by this model: `LEGAL_AGREEMENT_ACTIONS` ([audit.ts:694-701](../../packages/shared/src/audit.ts)) + the `legal:read` / `legal:manage` permissions ([rbac.ts:126-133](../../packages/shared/src/rbac.ts)).
