import { describe, expect, it } from 'vitest';

import { applyUpdate, captureUpdate, createDoc, encodeState, list, text } from './yjs-adapter';

/**
 * CONVERGENCE (Art. IV, PRD §5 & §6.2 acceptance): two clients editing the same content
 * offline converge after sync with no lost and no duplicated data, independent of the order
 * updates arrive.
 */
describe('CONVERGENCE: offline edits merge with no loss', () => {
  it('two offline checklist edits converge to a union (no lost items)', () => {
    const base = createDoc();
    captureUpdate(base, () => list<string>(base, 'cl').push(['milk']));
    const seed = encodeState(base);

    const a = createDoc();
    const b = createDoc();
    applyUpdate(a, seed);
    applyUpdate(b, seed);

    const ua = captureUpdate(a, () => list<string>(a, 'cl').push(['eggs']));
    const ub = captureUpdate(b, () => list<string>(b, 'cl').push(['bread']));

    // Exchange in opposite orders.
    applyUpdate(a, ub);
    applyUpdate(b, ua);

    const listA = list<string>(a, 'cl').toArray();
    const listB = list<string>(b, 'cl').toArray();
    expect([...listA].sort()).toEqual(['bread', 'eggs', 'milk']); // union, nothing lost
    expect(listA).toEqual(listB); // converged identically
  });

  it('two offline text edits merge with no lost or duplicated characters', () => {
    const base = createDoc();
    captureUpdate(base, () => text(base).insert(0, 'hello '));
    const seed = encodeState(base);

    const a = createDoc();
    const b = createDoc();
    applyUpdate(a, seed);
    applyUpdate(b, seed);

    const ua = captureUpdate(a, () => text(a).insert(text(a).length, 'world'));
    const ub = captureUpdate(b, () => text(b).insert(0, '>> '));

    applyUpdate(a, ub);
    applyUpdate(b, ua);

    const sa = text(a).toString();
    const sb = text(b).toString();
    expect(sa).toBe(sb); // converged
    expect(sa).toContain('hello ');
    expect(sa).toContain('world');
    expect(sa.startsWith('>> ')).toBe(true);
  });
});
