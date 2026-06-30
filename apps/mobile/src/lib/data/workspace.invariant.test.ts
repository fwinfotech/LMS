import { describe, expect, it } from 'vitest';

import { toViewNodes } from './workspace';

const garbage: unknown[] = [null, undefined, 0, 'x', true, {}, [null, 1, 'y'], [{ junk: true }]];

/** ENVELOPE-SAFE: the workspace mapper never throws on a malformed source. */
describe('workspace mapper ENVELOPE-SAFE invariant', () => {
  it('always returns an array of well-formed view nodes', () => {
    for (const g of garbage) {
      const nodes = toViewNodes(g);
      expect(Array.isArray(nodes)).toBe(true);
      for (const n of nodes) {
        expect(typeof n.id).toBe('string');
        expect(n.type).toBe('task');
      }
    }
  });
});
