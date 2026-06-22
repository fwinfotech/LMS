export interface ArrayDiff<T> {
  added: T[];
  removed: T[];
}

const keyOf = (v: unknown): string => (typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Set-style diff of two lists ("what changed since I last looked", PRD §7). */
export function diffArray<T>(before: readonly T[], after: readonly T[]): ArrayDiff<T> {
  const beforeKeys = new Set(before.map(keyOf));
  const afterKeys = new Set(after.map(keyOf));
  return {
    added: after.filter((v) => !beforeKeys.has(keyOf(v))),
    removed: before.filter((v) => !afterKeys.has(keyOf(v))),
  };
}

export interface TextDiff {
  before: string;
  after: string;
  changed: boolean;
}

export function diffText(before: string, after: string): TextDiff {
  return { before, after, changed: before !== after };
}
