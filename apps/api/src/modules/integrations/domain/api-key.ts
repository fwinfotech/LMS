import { createHash, randomBytes } from 'node:crypto';

import { safeEqualHex } from './signature';

/**
 * Managed API keys (028, Art. V). A key is `<prefix>.<secret>`: the prefix is a non-secret, indexed
 * lookup handle, the secret is shown exactly once. Only the SHA-256 hash of the full plaintext is
 * persisted, so a database disclosure never yields usable keys. Verification is a constant-time
 * hash compare to avoid a timing oracle.
 */
export interface GeneratedApiKey {
  readonly plaintext: string;
  readonly prefix: string;
  readonly keyHash: string;
}

export const hashApiKey = (plaintext: string): string =>
  createHash('sha256').update(plaintext).digest('hex');

export const generateApiKey = (): GeneratedApiKey => {
  const prefix = `lk_${randomBytes(4).toString('hex')}`; // 8 hex chars
  const secret = randomBytes(24).toString('hex'); // 48 hex chars
  const plaintext = `${prefix}.${secret}`;
  return { plaintext, prefix, keyHash: hashApiKey(plaintext) };
};

/** Split a presented key into its lookup prefix and verify against a stored hash (constant-time). */
export const parseApiKey = (plaintext: string): { prefix: string } | null => {
  const dot = plaintext.indexOf('.');
  if (dot <= 0) return null;
  const prefix = plaintext.slice(0, dot);
  return prefix.startsWith('lk_') ? { prefix } : null;
};

export const apiKeyMatches = (plaintext: string, storedHash: string): boolean =>
  safeEqualHex(hashApiKey(plaintext), storedHash);
