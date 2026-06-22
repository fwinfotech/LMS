/**
 * UUIDv7 (PRD §5.1): 48-bit unix-ms timestamp prefix + version/variant + random tail.
 * Time-sortable, which helps Postgres index locality. Time and randomness are injectable
 * so id generation is deterministic in tests.
 */
export interface UuidV7Options {
  /** ms since epoch; defaults to Date.now(). */
  now?: number;
  /** [0,1) source; defaults to Math.random. */
  random?: () => number;
}

function randomHex(rand: () => number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i += 1) s += Math.floor(rand() * 16).toString(16);
  return s;
}

export function uuidv7(opts: UuidV7Options = {}): string {
  const now = Math.floor(opts.now ?? Date.now());
  const rand = opts.random ?? Math.random;
  const tsHex = now.toString(16).padStart(12, '0').slice(-12); // 48-bit ms → 12 hex
  const timeLow = tsHex.slice(0, 8);
  const timeMid = tsHex.slice(8, 12);
  const verAndRandA = `7${randomHex(rand, 3)}`; // version 7 in the high nibble
  const variantNibble = (8 + Math.floor(rand() * 4)).toString(16); // 8..b
  const clockSeq = `${variantNibble}${randomHex(rand, 3)}`;
  const node = randomHex(rand, 12);
  return `${timeLow}-${timeMid}-${verAndRandA}-${clockSeq}-${node}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}
