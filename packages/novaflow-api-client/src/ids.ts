/** Idempotency-Key generator. Injectable so tests are deterministic (gotchas.md: never read a
 * non-deterministic source in code under test). Production uses the platform UUID generator. */
export type IdGenerator = () => string;

export const uuidGenerator: IdGenerator = () => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Fallback for environments without crypto.randomUUID (rare; keeps the client robust).
  return 'id-' + Math.abs(hashString(String(performanceNow()) + ':' + counter())).toString(36);
};

let _counter = 0;
function counter(): number {
  _counter += 1;
  return _counter;
}

function performanceNow(): number {
  const p = (globalThis as { performance?: { now?: () => number } }).performance;
  return p?.now ? p.now() : _counter;
}

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}
