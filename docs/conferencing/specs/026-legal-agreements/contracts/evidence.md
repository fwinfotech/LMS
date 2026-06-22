# Contract — Acceptance Evidence (026)

Read-only evidence plane. `@OrgScoped()` + `@RequirePermission('legal:read')` (Owner/Admin/**Auditor**). Source: [legal-agreement-admin.controller.ts:153-195](../../../apps/api/src/legal-agreements/legal-agreement-admin.controller.ts), [dto/legal-agreement-evidence.dto.ts](../../../apps/api/src/legal-agreements/dto/legal-agreement-evidence.dto.ts), [legal-agreement-export.ts](../../../apps/api/src/legal-agreements/legal-agreement-export.ts).

## GET /orgs/{orgId}/legal-agreements/{id}/acceptances — list acceptances

- **Permission:** `legal:read` · **Success:** 200
- **Response** `LegalAgreementAcceptanceListDto` = `{ items: LegalAgreementAcceptanceItemDto[] }`, newest-first (`acceptedAt desc`, then `id desc`).
- **`LegalAgreementAcceptanceItemDto`:**
  | field | type | note |
  | --- | --- | --- |
  | `acceptanceId` | string (uuid) | |
  | `agreementId` | string (uuid) | |
  | `agreementKey` | string | |
  | `agreementType` | enum `TOS\|PRIVACY\|DPA\|OTHER` | |
  | `version` | integer | the EXACT accepted version (auditor can tell v1 from v2) |
  | `acceptedByAccountId` | string (uuid) | the accepting Owner/Admin |
  | `signerName` | string \| null | optional signatory name (PII; on the record, never audited) |
  | `signerTitle` | string \| null | optional signatory title (PII; on the record, never audited) |
  | `acceptedAt` | string (date-time) | |
- **Errors:** 404 `LEGAL_AGREEMENT_NOT_FOUND`; 403.

## GET /orgs/{orgId}/legal-agreements/{id}/acceptances/export — export evidence

- **Permission:** `legal:read` · **Success:** 200 · **Header:** `cache-control: no-store`
- **Query** `ExportLegalAcceptancesQueryDto`: `format?` (`json\|csv`, default behaves as `json`).
- **Response:**
  - `format=csv` → a `text/...` CSV string (RFC-4180 quoted). Header row: `acceptanceId, agreementKey, agreementType, version, acceptedByAccountId, signerName, signerTitle, acceptedAt`. Rows newest-first.
  - `format=json` (or omitted) → `LegalAgreementAcceptanceListDto` (`{ items }`).
- **The agreement body is never included** — only the version reference. Org-scoped at the service layer (no cross-tenant data).
- **Errors:** 404; 403.
