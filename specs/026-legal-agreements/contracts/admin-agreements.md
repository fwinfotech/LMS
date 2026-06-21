# Contract — Admin Agreements (026)

Org-scoped admin plane. All routes: `@Controller('orgs/:orgId')` + `@OrgScoped()` + `@RequirePermission(...)`. `:orgId` is a uuid; a foreign org/id → **404 LEGAL_AGREEMENT_NOT_FOUND**. Source: [legal-agreement-admin.controller.ts](../../../apps/api/src/legal-agreements/legal-agreement-admin.controller.ts), [dto/legal-agreement.dto.ts](../../../apps/api/src/legal-agreements/dto/legal-agreement.dto.ts).

## POST /orgs/{orgId}/legal-agreements — author an agreement (+ v1)

- **Permission:** `legal:manage` (MFA-gated) · **Success:** 201
- **Request** `CreateLegalAgreementDto`:
  | field | type | required | constraints |
  | --- | --- | --- | --- |
  | `key` | string | yes | 1–120, slug `^[a-z0-9][a-z0-9._-]*$` (case-insensitive); unique per org |
  | `agreementType` | enum `TOS\|PRIVACY\|DPA\|OTHER` | yes | |
  | `name` | string | yes | 1–200 |
  | `description` | string | no | ≤ 2000 |
  | `version` | `LegalAgreementVersionInputDto` | yes | nested (below) |
- **`LegalAgreementVersionInputDto`:**
  | field | type | required | constraints |
  | --- | --- | --- | --- |
  | `version` | integer | yes | ≥ 1; MUST be `1` on create |
  | `effectiveFrom` | string (date-time) | yes | ISO-8601; may be future-dated |
  | `bodyI18nKey` | string | yes | 1–300 |
  | `bodyByLocale` | object `{<locale>: string}` | no | nullable |
- **Response** `LegalAgreementDetailDto` (see below). Audits `legal.agreement_published` + `legal.version_published`.
- **Errors:** 409 `LEGAL_AGREEMENT_VERSION_CONFLICT` (version != 1, or duplicate `key`); 403; 400.

## GET /orgs/{orgId}/legal-agreements — list the catalog

- **Permission:** `legal:read` · **Success:** 200
- **Query** `ListLegalAgreementsQueryDto`: `status?` (`ACTIVE\|RETIRED`), `agreementType?` (`TOS\|PRIVACY\|DPA\|OTHER`).
- **Response** `LegalAgreementListDto` = `{ agreements: LegalAgreementSummaryDto[] }`. Ordered status asc, createdAt desc.
- **`LegalAgreementSummaryDto`:** `id`, `key`, `agreementType`, `name`, `status`, `latestVersion: int|null`, `latestEffectiveFrom: string|null`, `currentlyEffectiveVersion: int|null`.

## GET /orgs/{orgId}/legal-agreements/{id} — get one + all versions

- **Permission:** `legal:read` · **Success:** 200
- **Response** `LegalAgreementDetailDto`: `id`, `key`, `agreementType`, `name`, `description: string|null`, `status`, `createdByAccountId`, `createdAt`, `currentlyEffectiveVersion: int|null`, `versions: LegalAgreementVersionDto[]` (ascending).
- **`LegalAgreementVersionDto`:** `id`, `version`, `effectiveFrom`, `bodyI18nKey`, `bodyByLocale: {<locale>:string}|null`, `publishedByAccountId`, `createdAt`.
- **Errors:** 404 `LEGAL_AGREEMENT_NOT_FOUND`.

## POST /orgs/{orgId}/legal-agreements/{id}/versions — publish a new version

- **Permission:** `legal:manage` (MFA-gated) · **Success:** 201
- **Request** `PublishLegalAgreementVersionDto` = `LegalAgreementVersionInputDto` (above). `version` MUST be strictly greater than the current latest.
- **Response** `LegalAgreementDetailDto` (fresh, with the new version). Audits `legal.version_published`.
- **Errors:** 409 `LEGAL_AGREEMENT_VERSION_CONFLICT` (`version <= latest`, or a P2002 race on `(agreementId, version)`); 404; 403; 400.

## POST /orgs/{orgId}/legal-agreements/{id}/retire — retire (idempotent)

- **Permission:** `legal:manage` (MFA-gated) · **Success:** 200
- **Request:** none. **Response** `LegalAgreementDetailDto` with `status: RETIRED`.
- **Behavior:** sets status RETIRED + audits `legal.agreement_retired`; if already RETIRED → an idempotent no-op (returns the detail, no audit). Prior versions/acceptances retained forever.
- **Errors:** 404; 403.

## POST /orgs/{orgId}/legal-agreements/{id}/accept — accept the effective version

- **Permission:** `legal:manage` (MFA-gated) · **Success:** 201
- **Request** `AcceptLegalAgreementDto`: `signerName?` (string ≤ 200, PII — never audited), `signerTitle?` (string ≤ 200, PII — never audited).
- **Behavior:** pins to the currently-effective version (greatest version with `effectiveFrom <= now`); creates an **append-only** acceptance; audits `legal.accepted` (PII-free: id/key/type/version only).
- **Response** `LegalAgreementAcceptanceItemDto` (see [evidence.md](./evidence.md)).
- **Errors:** 409 `LEGAL_AGREEMENT_VERSION_CONFLICT` (no currently-effective version); 404; 403; 400.
