import { SelectionModel } from '@novaflow/view-blocks';
import { describe, expect, it } from 'vitest';

import { pruneSelection, scopeForWidget } from './selection-scope';
import type { WidgetResolution } from './widget-resolution';

const savedView: WidgetResolution = { status: 'saved-view', widgetId: 'w1', viewId: 'view-1' };

/**
 * NAMED SAFETY INVARIANT — SELECTION-NEVER-REFERENCES-DELETED-NODE (049 FR-011, edge cases "stale
 * selection", "selection referencing nodes later deleted"). After pruning, the active selection — and
 * therefore every widget scope derived from it — references ONLY ids that still exist. A selection that
 * matches nothing prunes to empty rather than leaving dangling refs.
 */
describe('INVARIANT SELECTION-SCOPE: a widget scope never references a deleted node (049 T025)', () => {
  it('pruning drops every id not in the existing set', () => {
    const sel = new SelectionModel(['a', 'b', 'c', 'd']);
    const existing = ['a', 'c']; // b, d were deleted
    const pruned = pruneSelection(sel, existing);
    expect(new Set(pruned.ids())).toEqual(new Set(['a', 'c']));
    // The invariant: every surviving id is in the existing set.
    for (const id of pruned.ids()) expect(existing).toContain(id);
  });

  it('a fully-stale selection prunes to empty rather than leaving dangling refs', () => {
    const sel = new SelectionModel(['gone-1', 'gone-2']);
    const scope = scopeForWidget(sel, savedView, ['live-1', 'live-2']);
    expect(scope).toEqual({ applies: false, reason: 'EMPTY_SELECTION' });
  });

  it('the derived scope ids are always a subset of the existing ids (fuzz)', () => {
    for (let trial = 0; trial < 200; trial += 1) {
      const existing = Array.from({ length: 1 + Math.floor(Math.random() * 30) }, (_, i) => `e${i}`);
      const existingSet = new Set(existing);
      // A selection mixing existing + non-existing ids.
      const selIds = [
        ...existing.filter(() => Math.random() < 0.5),
        ...Array.from({ length: Math.floor(Math.random() * 10) }, (_, i) => `ghost${i}`),
      ];
      const scope = scopeForWidget(new SelectionModel(selIds), savedView, existing);
      if (scope.applies) {
        for (const id of scope.nodeIds) expect(existingSet.has(id)).toBe(true);
      }
    }
  });
});
