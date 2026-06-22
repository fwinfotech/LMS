import { describe, expect, it } from 'vitest';

import { defaultLayout, type Widget } from './dashboard';
import { resolveWidget } from './widget-resolution';

const widget = (id: string, kind: Widget['kind'], sourceRef: string): Widget => ({
  id,
  kind,
  layout: defaultLayout(),
  sourceRef,
  order: 0,
});

describe('widget-resolution (049 T013)', () => {
  const ctx = {
    existingViewIds: new Set(['view-1']),
    availableAnalytics: new Set(['forecast', 'cycle-time', 'cpm', 'board']),
  };

  it('resolves a saved-view widget to its View node id', () => {
    const r = resolveWidget(widget('w1', 'saved-view', 'view-1'), ctx);
    expect(r).toEqual({ status: 'saved-view', widgetId: 'w1', viewId: 'view-1' });
  });

  it('resolves a board widget as a backend analytic (not a Saved-View node)', () => {
    const r = resolveWidget(widget('wb', 'board', 'board'), ctx);
    expect(r).toMatchObject({ status: 'analytic', descriptor: { name: 'board' } });
  });

  it('resolves an analytic widget to its descriptor (not throwing)', () => {
    const r = resolveWidget(widget('w2', 'forecast', 'forecast'), ctx);
    expect(r).toEqual({
      status: 'analytic',
      widgetId: 'w2',
      descriptor: { name: 'forecast', params: {} },
    });
  });

  it('carries displayOptions into the analytic descriptor params', () => {
    const w = { ...widget('w3', 'cpm', 'cpm'), displayOptions: { atRiskThreshold: 2 } };
    const r = resolveWidget(w, ctx);
    expect(r).toMatchObject({ status: 'analytic', descriptor: { name: 'cpm', params: { atRiskThreshold: 2 } } });
  });

  it('returns source-unavailable (never throws) for a missing Saved View', () => {
    const r = resolveWidget(widget('w4', 'saved-view', 'gone'), ctx);
    expect(r).toEqual({
      status: 'source-unavailable',
      widgetId: 'w4',
      reason: 'MISSING_SAVED_VIEW',
      sourceRef: 'gone',
    });
  });

  it('returns source-unavailable for an analytic the backend does not offer', () => {
    const r = resolveWidget(widget('w5', 'forecast', 'forecast'), {
      existingViewIds: new Set(),
      availableAnalytics: new Set(),
    });
    expect(r).toMatchObject({ status: 'source-unavailable', reason: 'MISSING_ANALYTIC' });
  });
});
