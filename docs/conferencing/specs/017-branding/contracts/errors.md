# Error codes — Branding & White-Labeling (017)

Stable machine-readable `code`s (clients branch on `code`, never on `message`). Added
to `apps/api/src/common/error-codes.ts` (the `ERROR_CODES` tuple). HTTP status +
semantics below.

| Code | HTTP | When | Notes |
|---|---|---|---|
| `VALIDATION_FAILED` | 400 | Malformed body/param (bad hex, unknown enum, missing file). | Global `ValidationPipe`. |
| `PERMISSION_DENIED` | 403 | Caller lacks `branding:read` / `branding:manage` (incl. **Auditor** on any write). | Recorded `access.denied`. Default-deny (Article VI). |
| `MFA_ENROLLMENT_REQUIRED` | 403 | Owner/Admin without MFA on a privileged write (`branding:manage`). | The 001 privileged-MFA gate (existing). |
| `BRANDING_NOT_ENTITLED` | 403 | `whiteLabel: true` requested without the 015 `branding.whiteLabel` entitlement. | **Base branding still saves** (FR-015/US5-AS2). Default-deny on the premium capability. |
| `NOT_FOUND` | 404 | Foreign/unknown org, foreign/unknown logo asset, or unresolvable public asset id. | Indistinguishable from nonexistent — tenant isolation (Article VII). |
| `JOIN_LINK_INVALID` / `JOIN_LINK_REVOKED` / `JOIN_LINK_EXPIRED` | 403 | The join token on `POST /branding/join/resolve` does not resolve. | Reuses the existing 002 join-token semantics. |
| `BRANDING_PALETTE_UNSAFE` | 422 | A saved palette has **no** AA-accessible derivation for a required text/UI pair. | **Nothing saved** — the brand is never silently shipped unsafe (FR-005/edge case). The preview route reports this as `safe:false` instead of throwing. |
| `BRANDING_PATTERN_INVALID` | 422 | Empty / malformed / unknown-token room-name pattern. | **Prior pattern (or safe default) retained** (FR-008/edge case). |
| `BRAND_ASSET_TYPE_NOT_ALLOWED` | 422 | Upload content type outside the allow-list (png/jpeg/svg/webp). | **Existing branding unchanged** (FR-004/edge case). |
| `BRAND_ASSET_TOO_LARGE` | 422 | Upload exceeds `BRAND_ASSET_MAX_SIZE_BYTES`. | **Existing branding unchanged** (FR-004/edge case). |

## 403 vs 409 vs 422 semantics (Article XII)

- **403** = authorization / entitlement refusal (not permitted, no MFA, not entitled,
  bad join token). Default-deny; recorded.
- **422** = the request is well-formed and authorized but the *content* cannot be
  applied safely (unsafe palette, invalid pattern, disallowed/oversized asset). The
  prior valid state is preserved; nothing partial is persisted.
- **409** is **not** used by this feature — branding has no invalid *state transition*
  (it is last-write-wins config, not a state machine like subscriptions/legal-holds).
  Concurrent edits resolve by last-validated-write-wins, each independently audited
  (spec edge case), not a 409.
