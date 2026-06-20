import type { Dashboard } from '@novaflow/reporting';
import { describe, expect, it } from 'vitest';

import { mobileDashboardView, mobileSelection } from './dashboard';

const dashboard: Dashboard = {
  id: 'd1',
  workspaceId: 'w',
  createdBy: 'u',
  title: 'Mobile board',
  widgets: [
    { id: 'w2', kind: 'forecast', layout: { x: 0, y: 0, w: 4, h: 3 }, sourceRef: 'forecast', order: 1 },
    { id: 'w1', kind: 'saved-view', layout: { x: 0, y: 0, w: 4, h: 3 }, sourceRef: 'view-1', order: 0 },
    { id: 'w3', kind: 'cpm', layout: { x: 0, y: 0, w: 4, h: 3 }, sourceRef: 'cpm', order: 2 },
  ],
};

describe('mobile dashboard selector (049 T024)', () => {
  it('projects widgets in order, each resolved against the context', () => {
    const view = mobileDashboardView(dashboard, {
      existingViewIds: new Set(['view-1']),
      availableAnalytics: new Set(['forecast', 'cpm']),
    });
    expect(view.title).toBe('Mobile board');
    expect(view.widgets.map((w) => w.widget.id)).toEqual(['w1', 'w2', 'w3']);
    expect(view.widgets[0]!.resolution.status).toBe('saved-view');
    expect(view.widgets[1]!.resolution.status).toBe('analytic');
  });

  it('degrades a missing source to a placeholder rather than throwing', () => {
    const view = mobileDashboardView(dashboard, {
      existingViewIds: new Set(),
      availableAnalytics: new Set(),
    });
    expect(view.widgets.every((w) => w.resolution.status === 'source-unavailable')).toBe(true);
  });

  it('prunes a selection to existing node ids', () => {
    const sel = mobileSelection(['a', 'ghost'], ['a', 'b']);
    expect(sel.ids()).toEqual(['a']);
  });
});
