import { renderText } from './render-text';
import { type DocModel } from './schema';

/**
 * A readable added/removed diff between two document states (FR-017, P3). Works on the plain-text
 * projection (one logical line per block/list-item) so additions and removals are surfaced at a
 * human-readable granularity using a longest-common-subsequence line diff.
 */
export type DiffOp =
  | { kind: 'equal'; text: string }
  | { kind: 'added'; text: string }
  | { kind: 'removed'; text: string };

export interface RichDiff {
  ops: DiffOp[];
  changed: boolean;
}

function lines(model: DocModel): string[] {
  return renderText(model)
    .split('\n')
    .filter((l) => l.length > 0);
}

/** Classic LCS line diff between two doc states. */
export function diffDocs(from: DocModel, to: DocModel): RichDiff {
  const a = lines(from);
  const b = lines(to);
  const n = a.length;
  const m = b.length;

  // LCS table.
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'equal', text: a[i]! });
      i += 1;
      j += 1;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      ops.push({ kind: 'removed', text: a[i]! });
      i += 1;
    } else {
      ops.push({ kind: 'added', text: b[j]! });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: 'removed', text: a[i]! });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: 'added', text: b[j]! });
    j += 1;
  }

  const changed = ops.some((o) => o.kind !== 'equal');
  return { ops, changed };
}
