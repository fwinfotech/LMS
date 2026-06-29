/**
 * JWT claim decoding for the LMS access token (slice 201). DISPLAY/ROUTING ONLY — the server is the
 * sole authority on identity & authorization; never trust these claims for an access decision. Used
 * to derive the `X-Org-Id` (tenant) for authenticated requests from the token rather than a constant.
 *
 * Access-token claims (apps/api JwtTokenService.signAccess): { sub, tenantId, role, exp, iat }.
 */
export interface AccessTokenClaims {
  /** Subject = account id. */
  sub?: string;
  /** Tenant / org id. */
  tenantId?: string;
  role?: string;
  /** Expiry, seconds since epoch. */
  exp?: number;
  iat?: number;
}

/** Decodes a JWT payload (UTF-8 safe). Returns null for a malformed token — never throws. */
export function decodeJwtClaims(token: string): AccessTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const payload = parts[1];
  if (payload === undefined || payload.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(base64UrlToString(payload));
    if (typeof parsed !== 'object' || parsed === null) return null;
    return parsed as AccessTokenClaims;
  } catch {
    return null;
  }
}

/**
 * The tenant/org id to send as `X-Org-Id` on authenticated requests — taken from the token's
 * `tenantId` claim. Returns null when there is no token or no tenant claim.
 */
export function resolveTenantId(token: string | null): string | null {
  if (token === null) return null;
  const tenantId = decodeJwtClaims(token)?.tenantId;
  return typeof tenantId === 'string' && tenantId.length > 0 ? tenantId : null;
}

/** True when the token is expired at `nowSeconds`. A token without `exp` is treated as not-expired. */
export function isTokenExpired(token: string, nowSeconds: number): boolean {
  const exp = decodeJwtClaims(token)?.exp;
  return typeof exp === 'number' ? nowSeconds >= exp : false;
}

function base64UrlToString(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  let encoded = '';
  for (let i = 0; i < binary.length; i += 1) {
    encoded += `%${binary.charCodeAt(i).toString(16).padStart(2, '0')}`;
  }
  return decodeURIComponent(encoded);
}
