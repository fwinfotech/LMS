import { createHash } from 'node:crypto';

/**
 * Consent evidence lands in the append-only ledger, which erasure can never rewrite. So raw PII must
 * never be persisted there (FR-008): identifying fields are replaced by a one-way hash, and the blob
 * is bounded (FR-011 — no unbounded attacker-controlled JSON in an immutable table).
 */
const PII_KEYS = new Set(['ip', 'useragent', 'user_agent', 'email', 'phone', 'name']);
const MAX_KEYS = 20;
const MAX_VALUE_LEN = 512;

const hash = (v: string): string => createHash('sha256').update(v).digest('hex').slice(0, 32);

export const sanitizeEvidence = (
  raw: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (count >= MAX_KEYS) break;
    const str =
      typeof value === 'string'
        ? value
        : value === null || value === undefined
          ? ''
          : typeof value === 'object'
            ? JSON.stringify(value)
            : String(value);
    const clipped = str.slice(0, MAX_VALUE_LEN);
    if (PII_KEYS.has(key.toLowerCase())) {
      out[`${key}Hash`] = hash(clipped); // one-way: provenance is kept, raw PII is not
    } else {
      out[key] = clipped;
    }
    count += 1;
  }
  return out;
};
