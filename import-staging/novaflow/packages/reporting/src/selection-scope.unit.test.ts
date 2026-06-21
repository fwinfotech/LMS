import { SelectionModel } from '@novaflow/view-blocks';
import { describe, expect, it } from 'vitest';

import { scopeForWidget } from './selection-scope';
import type { WidgetResolution } from './widget-resolution';

const savedView: WidgetResolution = { status: 'saved-view', widgetId: 'w1', viewId: 'view-1' };
const forecast: WidgetResolution = { status: 'analytic', widgetId: 'w2', descriptor: { name: 'forecast', params: {} } };
const unavailable: WidgetResolution = {
  status: 'source-unavailable',
  widgetId: 'w3',
  reason: 'MISSING_SAVED_VIEW',
  sourceRef: 'gone',
};

describe('selection-scope (049 T026)', () => {
  const existing = ['a', 'b', 'c'];

  it('narrows a saved-view widget to the selected (pruned) ids', () => {
    const sel = new SelectionModel(['a', 'b']);
    const scope = scopeForWidget(sel, savedView, existing);
    expect(scope).toEqual({ applies: true, nodeIds: ['a', 'b'] });
  });

  it('narrows a node-scoped analytic (forecast) to the selection', () => {
    const sel = new SelectionModel(['a']);
    const scope = scopeForWidget(sel, forecast, existing);
    expect(scope).toEqual({ applies: true, nodeIds: ['a'] });
  });

  it('an empty selection restores full scope (not-applicable, never an error)', () => {
    const scope = scopeForWidget(new SelectionModel(), savedView, existing);
    expect(scope).toEqual({ applies: false, reason: 'EMPTY_SELECTION' });
  });

  it('a source-unavailable widget degrades to not-applicable, never an error', () => {
    const sel = new SelectionModel(['a']);
    expect(scopeForWidget(sel, unavailable, existing)).toEqual({ applies: false, reason: 'SOURCE_UNAVAILABLE' });
  });

  it('prunes the selection to existing ids before deciding scope', () => {
    // 'z' no longer exists → dropped; only 'a' survives.
    const sel = new SelectionModel(['a', 'z']);
    const scope = scopeForWidget(sel, savedView, existing);
    expect(scope).toEqual({ applies: true, nodeIds: ['a'] });
  });

  // SC-002 performance bound: selection→scope propagation on a 10k-node fixture stays well under 1s.
  it('propagates a selection over a 10k-node workspace within the 1s budget (T054)', () => {
    const ids = Array.from({ length: 10_000 }, (_, i) => `n${i}`);
    const sel = new SelectionModel(ids.slice(0, 5_000));
    const start = performance.now();
    const scope = scopeForWidget(sel, savedView, ids);
    const elapsed = performance.now() - start;
    expect(scope.applies).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });
});
