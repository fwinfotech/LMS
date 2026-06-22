# Quickstart: Versioned Legal Agreements & Trust Center (026)

How to exercise feature 026 locally against its REAL endpoints. The admin plane is org-scoped (Owner/Admin, MFA-gated for mutations; Owner/Admin/Auditor for reads); the Trust Center is `@Public`. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev DB up: `postgresql://videomeet:videomeet@localhost:5434/videomeet` (container `videomeet-pg`, or the Postgres.app cluster on 5434).
- From repo root: `pnpm install` (regenerates the Prisma client).
- Set the DB URL for DB-hitting commands: `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 026_legal_agreements
```
Adds the enums `LegalAgreementType` / `LegalAgreementStatus`, the models `LegalAgreement` / `LegalAgreementVersion` / `LegalAgreementAcceptance` (`@@map("legal_agreement_acceptance")`), the three `Organization` back-relations, and the feature-026 append-only `DO`-block (pasted into the migration's tail) that binds the 009 `BEFORE UPDATE/DELETE` triggers to `legal_agreement_acceptance`. Verify it is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Regenerate the API contract + client

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The UI consumes the regenerated `@repo/api-client` only (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 3. Author and version an agreement (US1 — `legal:manage`, MFA)

As an **Owner/Admin with MFA**:

1. **Author** a DPA (+ its v1):
   `POST /orgs/{orgId}/legal-agreements`
   ```json
   {
     "key": "dpa-2026",
     "agreementType": "DPA",
     "name": "Data Processing Agreement",
     "description": "Standard DPA",
     "version": {
       "version": 1,
       "effectiveFrom": "2026-01-01T00:00:00.000Z",
       "bodyI18nKey": "legal.dpa.v1",
       "bodyByLocale": { "en": "We process data as …", "hi": "हम डेटा …" }
     }
   }
   ```
   → **201** `LegalAgreementDetailDto` (agreement + its v1). Audits `legal.agreement_published` + `legal.version_published`.

2. **Publish v2** (a new clause):
   `POST /orgs/{orgId}/legal-agreements/{id}/versions`
   ```json
   { "version": 2, "effectiveFrom": "2026-06-01T00:00:00.000Z", "bodyI18nKey": "legal.dpa.v2" }
   ```
   → **201** (v1 retained, v2 added). Audits `legal.version_published`.

3. **List** the catalog: `GET /orgs/{orgId}/legal-agreements?status=ACTIVE&agreementType=DPA` → `LegalAgreementListDto` (each summary shows `latestVersion` + `currentlyEffectiveVersion`).

4. **Get** one: `GET /orgs/{orgId}/legal-agreements/{id}` → `LegalAgreementDetailDto` with all versions ordered ascending.

### Guard / negative cases (US1)

- Re-publish v2 (or lower): `POST …/{id}/versions` `{ "version": 2, … }` → **409 LEGAL_AGREEMENT_VERSION_CONFLICT** (non-monotonic).
- Create with `version.version !== 1` → **409** (the initial version must be 1).
- Re-author the same `key` → **409** (`@@unique([organizationId, key])`).
- `POST /orgs/{orgId}/legal-agreements/{id}/retire` → **200** `RETIRED`; a re-retire → **200** idempotent no-op. Prior versions/acceptances are retained.

## 4. Accept the currently-effective version (US2 — the procurement gate)

1. **Accept** (pins to the greatest version whose `effectiveFrom <= now`):
   `POST /orgs/{orgId}/legal-agreements/{id}/accept`
   ```json
   { "signerName": "Asha Rao", "signerTitle": "General Counsel" }
   ```
   → **201** `LegalAgreementAcceptanceItemDto` (pinned `version`, `acceptedByAccountId`, `acceptedAt`). Audits `legal.accepted` with a **PII-free** payload (NEVER the signer name/title).

2. **Fresh acceptance on a new version:** once v2 becomes effective, accepting again creates a NEW append-only acceptance pinned to v2. The prior v1 acceptance is retained (never deleted).

### Guard / negative cases (US2)

- Accept an agreement with **no currently-effective version** (e.g. only a future-dated v1) → **409 LEGAL_AGREEMENT_VERSION_CONFLICT**.
- Append-only proof: a raw SQL `UPDATE`/`DELETE` on `legal_agreement_acceptance` is **refused** by the 009 trigger (SC-001 — there is no API mutating surface; a change is a new record).

## 5. Evidence export (US3 — `legal:read`, Auditor-permitted)

1. `GET /orgs/{orgId}/legal-agreements/{id}/acceptances` → `LegalAgreementAcceptanceListDto` (newest-first).
2. `GET /orgs/{orgId}/legal-agreements/{id}/acceptances/export?format=csv` → a self-describing CSV (`cache-control: no-store`); `?format=json` (or omitted) → `{ items }`. Each row names the EXACT version, accepting account, optional signatory, and timestamp — **never the agreement body**.

## 6. Trust Center (US3 — `@Public`, no auth)

```
GET /trust-center/{orgId}/agreements
```
→ **200** `TrustCenterDto` — the org's **currently-effective published** agreements only (type, name, version, effectiveFrom, bodyI18nKey, bodyByLocale). No auth header.

### Guard / negative cases (Trust Center)

- A **RETIRED** agreement is excluded.
- A **future-only** agreement (no effective version yet) is excluded.
- Another org's agreements are never returned (the path `:orgId` scopes the raw query).
- An **unknown** org id → **200** with an empty list `{ "agreements": [] }` (never leaks existence).

## 7. Authorization & tenancy (SC-004 / SC-005)

- A **HOST** (or any non-Owner/Admin/Auditor) calling `GET …/legal-agreements` → **403 PERMISSION_DENIED** (cannot even read).
- An **Auditor** may read the catalog / acceptances / export but author/version/retire/accept → **403** (read-only).
- An Admin **without MFA** on any `legal:manage` route → **403 MFA_ENROLLMENT_REQUIRED**.
- Org B addressing org A's agreement id (or a foreign `:orgId`) → **404 LEGAL_AGREEMENT_NOT_FOUND** (indistinguishable from nonexistent).

## 8. Run the gates (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build
pnpm -r --workspace-concurrency=1 test
```
Targeted spec files: [`us1-legal-agreement-author-version.spec.ts`](../../apps/api/test/us1-legal-agreement-author-version.spec.ts), [`us2-legal-agreement-accept.spec.ts`](../../apps/api/test/us2-legal-agreement-accept.spec.ts), [`legal-agreement-immutability.spec.ts`](../../apps/api/test/legal-agreement-immutability.spec.ts), [`legal-agreement-tenant-isolation.spec.ts`](../../apps/api/test/legal-agreement-tenant-isolation.spec.ts), [`legal-agreement-admin-authz.spec.ts`](../../apps/api/test/legal-agreement-admin-authz.spec.ts), [`legal-agreement-trust-center.spec.ts`](../../apps/api/test/legal-agreement-trust-center.spec.ts), [`legal-agreement-audit-coverage.spec.ts`](../../apps/api/test/legal-agreement-audit-coverage.spec.ts), plus the `rbac.test.ts` matrix rows for `legal:read` / `legal:manage`.
