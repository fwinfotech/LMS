/**
 * Consent status view models + defensive mappers (slice 215). `/consents/me` returns the catalogue of
 * purposes with the learner's grant status; the screen toggles each via grant/withdraw.
 */
export interface ConsentStatus {
  purpose: string;
  name: string;
  granted: boolean;
  since: string | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function unwrap(body: unknown): unknown {
  if (isRecord(body) && 'data' in body) return body['data'];
  return body;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function strOrNull(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}
function arrayFrom(d: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(d)) return d;
  if (isRecord(d)) for (const k of keys) if (Array.isArray(d[k])) return d[k] as unknown[];
  return [];
}

export function mapConsents(body: unknown): ConsentStatus[] {
  return arrayFrom(unwrap(body), 'status', 'items', 'consents')
    .filter(isRecord)
    .map((r) => ({
      purpose: str(r['purpose']),
      name: str(r['name']),
      granted: r['granted'] === true,
      since: strOrNull(r['since']),
    }))
    .filter((c) => c.purpose.length > 0);
}
