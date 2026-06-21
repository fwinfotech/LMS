import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** A freshly minted SCIM bearer token + its non-reversible digest (the digest is what we persist). */
export interface MintedScimToken {
  /** The plaintext bearer token — shown ONCE at creation, like an epic-041 API key (FR-046). */
  token: string;
  /** The non-reversible digest stored in `scim_connections.token_digest`. */
  digest: string;
}

const PREFIX = 'nfscim_';

/**
 * Mint a per-connection SCIM bearer token (057, FR-009/FR-046). The plaintext is returned ONCE; only
 * the digest is ever persisted, so a leaked database never yields a usable token.
 */
export function mintScimToken(rand: () => Buffer = () => randomBytes(32)): MintedScimToken {
  const token = `${PREFIX}${rand().toString('base64url')}`;
  return { token, digest: digestScimToken(token) };
}

/** Non-reversible SHA-256 digest of a SCIM token (the persisted form). */
export function digestScimToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** True when the presented token looks like a SCIM bearer token (cheap shape check before any DB hit). */
export function isScimToken(token: string): boolean {
  return token.startsWith(PREFIX);
}

/**
 * Constant-time comparison of a presented token's digest against a stored digest (FR-009). Uses
 * `timingSafeEqual` so a token cannot be discovered by timing the comparison. Returns false on any
 * length mismatch (which `timingSafeEqual` would otherwise throw on).
 */
export function verifyScimToken(presented: string, storedDigest: string): boolean {
  const presentedDigest = Buffer.from(digestScimToken(presented), 'hex');
  const stored = Buffer.from(storedDigest, 'hex');
  if (presentedDigest.length !== stored.length || stored.length === 0) return false;
  return timingSafeEqual(presentedDigest, stored);
}
