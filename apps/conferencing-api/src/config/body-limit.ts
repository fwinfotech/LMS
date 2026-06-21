/**
 * Feature 017 — the JSON body-size limit for the API. Brand-asset logo uploads carry a
 * base64-encoded image body (≈ 1.37× the raw bytes), so the HTTP body limit must sit
 * comfortably above the brand-asset ceiling (BRAND_ASSET_MAX_SIZE_BYTES, default 2 MiB)
 * for a near-max logo to reach the handler — where the service enforces the precise
 * size limit (BRAND_ASSET_TOO_LARGE). Applied in main.ts AND the test harness so the
 * boundary behaves identically in both (the production gate stays the service check).
 */
export const API_JSON_BODY_LIMIT = '8mb';
