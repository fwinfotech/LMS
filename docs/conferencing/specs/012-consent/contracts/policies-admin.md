# Contract — Admin policy plane (author / version / retire)

`@OrgScoped` member surfaces over `TenantPrismaService` (auto tenant-scoped). Mirrors the
011 `templates-admin` surface. **Manage** = `consent:manage` (Owner/Admin only;
MFA-gated/privileged). **Read** = `consent:read` (Owner/Admin/**Auditor**; non-mutating).
Base path: `/orgs/{orgId}/consent-policies`.

A **policy** is a logical, versioned notice. A new **version** is published as an
immutable child — the prior version is **never edited in place** (FR-002). Monotonicity
(`version` strictly increasing) and at-least-one localization are enforced on write.

---

## POST `/orgs/{orgId}/consent-policies` — author a new policy (+ its v1)

**Auth**: `consent:manage`. **Audit**: `consent.policy_published` +
`consent.version_published` (v1).

Request (`CreateConsentPolicyDto`):

```jsonc
{
  "key": "therapy.telehealth_consent",      // stable logical key (unique per org); templates reference it
  "vertical": "THERAPY",                      // LEGAL | THERAPY | EDUCATION | FITNESS
  "audienceRole": "PARTICIPANT",              // optional; null = all audiences
  "name": "Telehealth Session Consent",      // display name (may carry org text)
  "description": "Consent to a tele-therapy session.", // optional
  "version": {                                 // the initial published version (v1)
    "version": 1,                              // must be 1 on create
    "effectiveFrom": "2026-06-12T00:00:00.000Z",
    "bodyI18nKey": "consent.therapy.telehealth.body",
    "bodyByLocale": { "en": "…", "hi": "…" }, // optional org-authored overrides; >=1 localization required
    "acknowledgmentLabelI18nKey": "consent.therapy.telehealth.ack"
  }
}
```

Response `201` (`ConsentPolicyDetailDto`): the policy + its versions array (one entry).

Errors: `422 VALIDATION_FAILED` (missing localization / bad shape); `409
CONSENT_VERSION_CONFLICT` (initial version != 1); `409` duplicate `key`
(`@@unique([organizationId, key])`); `403 PERMISSION_DENIED` / `MFA_ENROLLMENT_REQUIRED`
(non-Admin or un-MFA'd Owner/Admin).

---

## GET `/orgs/{orgId}/consent-policies` — list the org catalog

**Auth**: `consent:read`. **Not audited** (a read). Query: `status?` (ACTIVE|RETIRED),
`vertical?`. Response `200` (`ConsentPolicyListDto`): summaries
(`id`, `key`, `vertical`, `audienceRole`, `name`, `status`, `latestVersion`,
`latestEffectiveFrom`, `currentlyEffectiveVersion`). Auditor sees the same read.

## GET `/orgs/{orgId}/consent-policies/{id}` — one policy + all versions

**Auth**: `consent:read`. Response `200` (`ConsentPolicyDetailDto`): the policy + the
full ordered `versions[]` (each: `version`, `effectiveFrom`, `bodyI18nKey`,
`bodyByLocale`, `acknowledgmentLabelI18nKey`, `publishedByAccountId`, `createdAt`). A
foreign org's id → `404 CONSENT_POLICY_NOT_FOUND`.

---

## POST `/orgs/{orgId}/consent-policies/{id}/versions` — publish a new version

**Auth**: `consent:manage`. **Audit**: `consent.version_published`. This is how a policy
changes (FR-002) — it **never** edits an existing version.

Request (`PublishConsentVersionDto`):

```jsonc
{
  "version": 2,                               // strictly greater than the current latest (monotonic)
  "effectiveFrom": "2026-07-01T00:00:00.000Z",// may be future-dated (a not-yet-effective draft)
  "bodyI18nKey": "consent.therapy.telehealth.body.v2",
  "bodyByLocale": { "en": "…", "hi": "…" },
  "acknowledgmentLabelI18nKey": "consent.therapy.telehealth.ack"
}
```

Response `201` (`ConsentPolicyDetailDto`). **Effect** (FR-012/SC-003): once
`effectiveFrom <= now`, prior-version acceptances **no longer satisfy** the requirement —
a fresh acceptance of this version is required at the next join. A **future-dated**
`effectiveFrom` does **not** invalidate current acceptances until it becomes effective
(C5). Errors: `409 CONSENT_VERSION_CONFLICT` (version not strictly greater); `422
VALIDATION_FAILED` (no localization); `403` as above.

---

## POST `/orgs/{orgId}/consent-policies/{id}/retire` — retire a policy

**Auth**: `consent:manage`. **Audit**: `consent.policy_retired`. Idempotent (already
RETIRED → no-op, same body). Sets `status = RETIRED` — the policy is **no longer required
for new joins**, but all prior versions + acceptances are **retained forever** for
evidence (never deleted). Response `200` (`ConsentPolicyDetailDto`).

---

## Idempotency & invariants

- **Versioning is additive-only** — the admin update path can only **insert** a new
  version; there is no PATCH/PUT on a published version's body (FR-002, enforced + tested
  via a snapshot-immutability check).
- **Monotonic versions** — `@@unique([policyId, version])` + a strictly-greater check on
  publish (Article XII).
- **Idempotent author/retire** — re-authoring the same `key` is a `409` duplicate (or an
  idempotent upsert for the seed path); re-retiring is a no-op.
- **Tenant isolation** — every row is `organizationId`-scoped through `TenantPrismaService`;
  a foreign org is `404` everywhere (Article VII / SC-007).
