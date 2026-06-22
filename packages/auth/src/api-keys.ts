import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { type Action, can, MIN_ROLE, type Role } from '@repo/permissions';
import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * API-key primitives (US3, FR-013–FR-019). A key is a non-interactive principal: it carries an
 * attached `role` AND an explicit set of `scopes` (each scope a member of the `Action` union). Its
 * effective ability is the INTERSECTION `role ∩ scopes` — a key can never act outside its scopes,
 * and never above what the role permits (INV-NO-ESCALATION).
 *
 * The plaintext is shown once at creation: `<prefix>.<secret>`. Only the secret's digest is stored.
 */
const PREFIX = 'nfk';
const ID_BYTES = 6;
const SECRET_BYTES = 24;

export interface MintedApiKey {
  /** Public, non-secret identifier embedded in the plaintext (also used to find the key on use). */
  prefix: string;
  /** The full plaintext to show ONCE: `<prefix>.<secret>`. */
  plaintext: string;
  /** Non-reversible digest of the secret, safe to persist. */
  digest: string;
}

export function mintApiKey(): MintedApiKey {
  const prefix = `${PREFIX}_${randomBytes(ID_BYTES).toString('hex')}`;
  const secret = randomBytes(SECRET_BYTES).toString('base64url');
  return { prefix, plaintext: `${prefix}.${secret}`, digest: hashKey(secret) };
}

export function hashKey(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function verifyKey(secret: string, digest: string): boolean {
  const a = Buffer.from(hashKey(secret));
  const b = Buffer.from(digest);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Split a presented plaintext key into its prefix and secret. Returns null when malformed. */
export function parseApiKey(plaintext: string): { prefix: string; secret: string } | null {
  if (typeof plaintext !== 'string') return null;
  const dot = plaintext.indexOf('.');
  if (dot <= 0 || dot === plaintext.length - 1) return null;
  const prefix = plaintext.slice(0, dot);
  const secret = plaintext.slice(dot + 1);
  if (!prefix.startsWith(`${PREFIX}_`) || !secret) return null;
  return { prefix, secret };
}

/**
 * Validate that every requested scope is a real `Action`. Returns the typed scope list, or throws
 * a VALIDATION_FAILED (never a 500) when any scope is unknown or the list is empty/duplicated.
 */
export function validateScopes(scopes: readonly string[]): Action[] {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new ValidationFailedError('At least one scope is required', { scopes });
  }
  const known = new Set<string>(Object.keys(MIN_ROLE));
  const out: Action[] = [];
  const seen = new Set<string>();
  for (const s of scopes) {
    if (!known.has(s)) {
      throw new ValidationFailedError(`Unknown scope '${s}'`, { scope: s });
    }
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s as Action);
    }
  }
  return out;
}

/**
 * Effective ability of an API key for a given action: permitted only when the action is in the
 * key's scopes AND the key's role can perform it (role ∩ scopes). This is the escalation gate.
 */
export function keyCan(role: Role, scopes: readonly Action[], action: Action): boolean {
  return scopes.includes(action) && can(role, action);
}
