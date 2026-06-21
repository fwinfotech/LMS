# Contract — Trust Center (026)

The `@Public` content surface — no auth. `@Controller('trust-center')`. It uses the raw global `PrismaClient` scoped EXPLICITLY by the path `:orgId` (a public route has no actor/membership, so it must NOT touch the request-scoped tenant client — the branding-public precedent). Source: [legal-agreements-public.controller.ts](../../../apps/api/src/legal-agreements/legal-agreements-public.controller.ts), `TrustCenterDto` in [dto/legal-agreement.dto.ts:236-267](../../../apps/api/src/legal-agreements/dto/legal-agreement.dto.ts).

## GET /trust-center/{orgId}/agreements — read currently-effective agreements

- **Access:** `@Public()` (no auth) · **Success:** 200
- **Path:** `orgId` (uuid).
- **Behavior:** returns the org's **ACTIVE** agreements, each reduced to its **currently-effective** version — the greatest version whose `effectiveFrom <= now`. RETIRED agreements and future-dated (not-yet-effective) versions are **excluded**. An agreement with no currently-effective version is omitted. An unknown org id → an **empty list** (never leaks existence). It is content-only — it NEVER reveals acceptances or any other org data.
- **Response** `TrustCenterDto` = `{ agreements: TrustCenterAgreementDto[] }` (ordered by agreement `createdAt asc`).
- **`TrustCenterAgreementDto`:**
  | field | type | note |
  | --- | --- | --- |
  | `key` | string | |
  | `agreementType` | enum `TOS\|PRIVACY\|DPA\|OTHER` | |
  | `name` | string | |
  | `version` | integer | the currently-effective version |
  | `effectiveFrom` | string (date-time) | |
  | `bodyI18nKey` | string | the localizable body key |
  | `bodyByLocale` | object `{<locale>: string}` \| null | org-authored per-locale overrides |

### Examples

- Org with an effective v2 DPA + a future-dated TOS v1 → only the DPA at v2 is returned.
- A RETIRED agreement → not returned.
- `GET /trust-center/<unknown-uuid>/agreements` → `{ "agreements": [] }`.
