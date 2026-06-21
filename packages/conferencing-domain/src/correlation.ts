/**
 * Generates a correlation id for request tracing.
 *
 * Uses the WHATWG `crypto.randomUUID()` available in Node >= 19 and all
 * modern browsers, so this works in both backend and frontend packages.
 */
export function correlationId(): string {
  return globalThis.crypto.randomUUID();
}
