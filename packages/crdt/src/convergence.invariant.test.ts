import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { applyUpdate, captureUpdate, createDoc, encodeState, list, text, xml } from './yjs-adapter';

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

  // 053 INV-RICH-CONVERGENCE (domain-level): order-independent merge of Y.XmlFragment updates yields
  // identical state — the foundation that lets the rich editor converge over the op endpoints (FR-009).
  it('two disjoint rich Y.XmlFragment edits merge order-independently to identical state', () => {
    const base = createDoc();
    captureUpdate(base, () => {
      const p = new Y.XmlElement('paragraph');
      const t = new Y.XmlText();
      t.insert(0, 'base');
      p.insert(0, [t]);
      xml(base).insert(0, [p]);
    });
    const seed = encodeState(base);

    const a = createDoc();
    const b = createDoc();
    applyUpdate(a, seed);
    applyUpdate(b, seed);

    // A prepends a heading; B appends a bullet list — disjoint rich edits.
    const ua = captureUpdate(a, () => {
      const h = new Y.XmlElement('heading1');
      const t = new Y.XmlText();
      t.insert(0, 'Top');
      h.insert(0, [t]);
      xml(a).insert(0, [h]);
    });
    const ub = captureUpdate(b, () => {
      const li = new Y.XmlElement('listItem');
      const t = new Y.XmlText();
      t.insert(0, 'item');
      li.insert(0, [t]);
      const ul = new Y.XmlElement('bulletList');
      ul.insert(0, [li]);
      xml(b).insert(xml(b).length, [ul]);
    });

    // Exchange in opposite orders.
    applyUpdate(a, ub);
    applyUpdate(b, ua);

    expect(xml(a).toString()).toBe(xml(b).toString()); // converged, order-independent
    expect(xml(a).toString()).toContain('Top');
    expect(xml(a).toString()).toContain('base');
    expect(xml(a).toString()).toContain('item');
  });

  it('a remote rich op merges without discarding the local in-progress edit (FR-010)', () => {
    const local = createDoc();
    const remote = createDoc();
    // Local user is mid-edit: a paragraph they just typed.
    const localEdit = captureUpdate(local, () => {
      const p = new Y.XmlElement('paragraph');
      const t = new Y.XmlText();
      t.insert(0, 'local-typing');
      p.insert(0, [t]);
      xml(local).insert(0, [p]);
    });
    // A remote op arrives (built independently).
    const remoteEdit = captureUpdate(remote, () => {
      const p = new Y.XmlElement('paragraph');
      const t = new Y.XmlText();
      t.insert(0, 'remote');
      p.insert(0, [t]);
      xml(remote).insert(0, [p]);
    });
    applyUpdate(local, remoteEdit); // merge remote into the live local doc
    // The local in-progress content survives the merge.
    expect(xml(local).toString()).toContain('local-typing');
    expect(xml(local).toString()).toContain('remote');
    // And the same updates converge regardless of which side is "remote".
    applyUpdate(remote, localEdit);
    expect(xml(local).toString()).toBe(xml(remote).toString());
  });
});
