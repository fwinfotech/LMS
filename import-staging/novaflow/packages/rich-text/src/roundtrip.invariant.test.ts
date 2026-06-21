import { applyUpdate, captureUpdate, createDoc, encodeState } from '@novaflow/crdt';
import { describe, expect, it } from 'vitest';

import { renderHtml } from './render-html';
import { type DocModel } from './schema';
import { readDocModel, writeDocModel } from './yjs-doc';

/**
 * INV-RICH-ROUNDTRIP (FR-006, SC-002): structured content persisted as `Y.XmlFragment` ops,
 * reconstructed from those ops, and rendered is structure-identical with zero raw-markup leakage.
 *
 * This proves the persistence path the editor relies on: a DocModel written into a Yjs document and
 * carried as binary updates reconstructs (in a fresh doc) to the same model and the same rendered HTML
 * — the property that makes the live editor and the historical preview render identically.
 */
const sample: DocModel = {
  blocks: [
    { type: 'heading1', content: [{ text: 'Plan' }] },
    {
      type: 'paragraph',
      content: [
        { text: 'See ' },
        { text: 'the spec', marks: [{ type: 'link', href: 'https://spec' }] },
        { text: ' and ' },
        { text: 'note', marks: [{ type: 'bold' }] },
        { text: '.' },
      ],
    },
    { type: 'bulletList', items: [{ content: [{ text: 'one' }] }, { content: [{ text: 'two' }] }] },
    { type: 'orderedList', items: [{ content: [{ text: 'first' }] }] },
    { type: 'codeBlock', content: [{ text: 'x=1' }] },
  ],
};

describe('INVARIANT INV-RICH-ROUNDTRIP', () => {
  it('persist (as ops) -> reconstruct -> render is structure-identical', () => {
    // Author into a doc and capture the binary updates (what the op endpoints carry).
    const authored = createDoc();
    const update = captureUpdate(authored, () => writeDocModel(authored, sample));
    const before = renderHtml(readDocModel(authored));

    // Reconstruct in a fresh doc from the ops only — no shared state.
    const reconstructed = createDoc();
    applyUpdate(reconstructed, update);

    const model = readDocModel(reconstructed);
    expect(model).toEqual(sample); // structure-identical
    expect(renderHtml(model)).toBe(before); // renders identically

    // No raw markup leaks: the persisted/rendered HTML carries only allowed tags + escaped text.
    expect(renderHtml(model)).not.toContain('<script');
  });

  it('a full-state snapshot reconstructs identically (the load path)', () => {
    const authored = createDoc();
    writeDocModel(authored, sample);
    const snapshot = encodeState(authored);

    const loaded = createDoc();
    applyUpdate(loaded, snapshot);
    expect(readDocModel(loaded)).toEqual(sample);
  });
});
