import jwt from 'jsonwebtoken';

/** The minimal LMS access-token claims a product bridge needs. Deliberately NO `role` — a product's
 * authz role must come from that product's own membership, never the LMS token (no cross-product escalation). */
export interface LmsAccessClaims {
  accountId: string;
  tenantId: string;
}

/**
 * Verify an LMS-issued access token for the cross-product login bridge (integration workstream 075). Reads
 * the shared `JWT_ACCESS_SECRET` from the environment directly — NOT via AuthModule — so this stays a leaf
 * import usable by any product guard/seam WITHOUT dragging AuthModule into that product's standalone test
 * harness (the 072 coupling lesson). Fail-closed: any bad/expired/forged token returns null.
 */
export function verifyLmsAccessToken(token: string): LmsAccessClaims | null {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) return null;
  try {
    // Pin the algorithm allowlist (defense-in-depth) — only the HS256 we sign with is accepted.
    const d = jwt.verify(token, secret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (!d.sub || !d.tenantId) return null;
    return { accountId: String(d.sub), tenantId: String(d.tenantId) };
  } catch {
    return null;
  }
}
