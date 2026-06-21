import { describe, expect, it } from 'vitest';

import { diffDocs } from './diff';
import { type DocModel } from './schema';

/**
 * Rich added/removed diff (FR-017): added vs removed content is correctly distinguished between two
 * doc states; identical states report no differences.
 */
const docOf = (...lines: string[]): DocModel => ({
  blocks: lines.map((text) => ({ type: 'paragraph', content: [{ text }] })),
});

describe('diffDocs', () => {
  it('reports no differences for identical states', () => {
    const a = docOf('alpha', 'beta');
    const d = diffDocs(a, a);
    expect(d.changed).toBe(false);
    expect(d.ops.every((o) => o.kind === 'equal')).toBe(true);
  });

  it('distinguishes added and removed lines', () => {
    const from = docOf('keep', 'remove-me');
    const to = docOf('keep', 'add-me');
    const d = diffDocs(from, to);
    expect(d.changed).toBe(true);
    expect(d.ops).toContainEqual({ kind: 'removed', text: 'remove-me' });
    expect(d.ops).toContainEqual({ kind: 'added', text: 'add-me' });
    expect(d.ops).toContainEqual({ kind: 'equal', text: 'keep' });
  });

  it('handles a pure addition', () => {
    const d = diffDocs(docOf('a'), docOf('a', 'b'));
    expect(d.changed).toBe(true);
    expect(d.ops.filter((o) => o.kind === 'added')).toEqual([{ kind: 'added', text: 'b' }]);
  });
});
