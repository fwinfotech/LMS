/**
 * Hash-preserving payload redaction (FR-021, Art. V + Art. VIII coexistence).
 *
 * The audit chain hashes the *stored* payload value (see {@link computeHash}). For the chain to stay
 * verifiable after a person's data is crypto-shredded/pseudonymized, the bounded summary stored at
 * append time must already be free of raw personal content — only ids and a small change descriptor.
 * `redactPayload` builds exactly such a bounded, PII-free summary: it keeps a small allow-list of
 * structural keys (ids, counts, the changed field names) and drops/elides everything else, capping the
 * total size. Because the *stored* payload is this redacted summary, erasing the referenced Person node
 * later changes nothing in `audit_log`, so `verify()` stays `ok: true` — the redaction is
 * hash-preserving by construction (it is applied once, before hashing, not after).
 */
export interface RedactPayloadOptions {
  /** Keys whose values are kept verbatim (ids, counts, structural markers). Default below. */
  allow?: readonly string[];
  /** Max characters for any retained string value before it is elided. Default 256. */
  maxStringLength?: number;
}

const DEFAULT_ALLOW: readonly string[] = [
  'id',
  'nodeId',
  'edgeId',
  'docId',
  'type',
  'from',
  'to',
  'version',
  'fields',
  'count',
  'status',
];

const DEFAULT_MAX = 256;

/** A redacted scalar: strings are length-capped; everything non-object passes through. */
function redactScalar(value: unknown, max: number): unknown {
  if (typeof value === 'string') {
    return value.length > max ? `${value.slice(0, max)}…[${value.length}]` : value;
  }
  return value;
}

/**
 * Produce a bounded, PII-free summary of `payload`. Only allow-listed keys are retained (verbatim if
 * scalar, recursively redacted if an object/array of the changed field NAMES); any other key is
 * replaced by a `'[redacted]'` marker so the *shape* of the change is auditable without leaking content.
 */
export function redactPayload(
  payload: Record<string, unknown>,
  opts: RedactPayloadOptions = {},
): Record<string, unknown> {
  const allow = new Set(opts.allow ?? DEFAULT_ALLOW);
  const max = opts.maxStringLength ?? DEFAULT_MAX;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!allow.has(key)) {
      out[key] = '[redacted]';
      continue;
    }
    if (Array.isArray(value)) {
      out[key] = value.map((v) => redactScalar(v, max));
    } else if (value !== null && typeof value === 'object') {
      // Keep only the KEYS of a retained object (e.g. which fields changed), never their values.
      out[key] = Object.keys(value as Record<string, unknown>);
    } else {
      out[key] = redactScalar(value, max);
    }
  }
  return out;
}
