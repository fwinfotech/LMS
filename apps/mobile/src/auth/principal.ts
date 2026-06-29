import { decodeJwtClaims } from '../lib/jwt';

/**
 * The learner id used to scope on-device downloads and the offline queue — taken from the access
 * token's `sub` (account) claim, so no extra profile fetch is needed at startup. Returns null when
 * there is no token or no subject.
 */
export function learnerIdFromToken(token: string | null): string | null {
  if (token === null) return null;
  const sub = decodeJwtClaims(token)?.sub;
  return typeof sub === 'string' && sub.length > 0 ? sub : null;
}
