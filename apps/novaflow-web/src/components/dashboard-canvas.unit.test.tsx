// @vitest-environment jsdom
import type { Dashboard } from '@repo/novaflow-api-client';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { DashboardCanvas } from './dashboard-canvas';

const dashboard = (widgets: Dashboard['widgets']): Dashboard => ({
  id: 'd1',
  workspaceId: 'ws-1',
  createdBy: 'a',
  title: 'Delivery',
  widgets,
});

const mount = (handler: (method: string, path: string, body: unknown) => HttpResponseLike) => {
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <DashboardCanvas />
    </RuntimeProvider>,
  );
};

describe('DashboardCanvas (049 T019)', () => {
  it('renders the empty state with an add-widget affordance for an empty dashboard', async () => {
    mount((method, path) => {
      if (method === 'GET' && path === '/v1/dashboards') return data(200, [dashboard([])]);
      if (method === 'GET' && path === '/v1/dashboards/d1') return data(200, dashboard([]));
      return apiErr(404, 'NOT_FOUND', 'no');
    });
    expect(await screen.findByTestId('empty-state')).toBeTruthy();
    expect(screen.getByText('Add your first widget')).toBeTruthy();
  });

  it('renders widgets on the grid and exposes per-widget + whole-dashboard export actions', async () => {
    const widgets: Dashboard['widgets'] = [
      { id: 'w1', kind: 'forecast', layout: { x: 0, y: 0, w: 4, h: 3 }, sourceRef: 'forecast', order: 0 },
      { id: 'w2', kind: 'board', layout: { x: 4, y: 0, w: 4, h: 3 }, sourceRef: 'board', order: 1 },
    ];
    mount((method, path) => {
      if (method === 'GET' && path === '/v1/dashboards') return data(200, [dashboard(widgets)]);
      if (method === 'GET' && path === '/v1/dashboards/d1') return data(200, dashboard(widgets));
      if (path === '/v1/analytics/summary') return data(200, { collection: 'Task', now: 0, backlog: 0 });
      if (path === '/v1/analytics/board') return data(200, { rows: [], scoped: false });
      return apiErr(404, 'NOT_FOUND', 'no');
    });
    expect(await screen.findByTestId('widget-grid')).toBeTruthy();
    expect(screen.getAllByTestId('widget-frame')).toHaveLength(2);
    // Whole-dashboard export controls are present.
    expect(screen.getByText('Export CSV')).toBeTruthy();
    expect(screen.getByText('Export PDF')).toBeTruthy();
  });

  it('renders a no-dashboards state when the workspace has none', async () => {
    mount((method, path) => {
      if (method === 'GET' && path === '/v1/dashboards') return data(200, []);
      return apiErr(404, 'NOT_FOUND', 'no');
    });
    expect(await screen.findByTestId('no-dashboards')).toBeTruthy();
  });

  it('cross-widget selection: clicking a board row narrows other widgets and shows a clear control', async () => {
    const widgets: Dashboard['widgets'] = [
      { id: 'w1', kind: 'board', layout: { x: 0, y: 0, w: 4, h: 3 }, sourceRef: 'board', order: 0 },
      { id: 'w2', kind: 'forecast', layout: { x: 4, y: 0, w: 4, h: 3 }, sourceRef: 'forecast', order: 1 },
    ];
    const boardRows = [{ id: 'n1', title: 'Pick me', status: 'open', assignee: '', estimate: '' }];
    mount((method, path) => {
      if (method === 'GET' && path === '/v1/dashboards') return data(200, [dashboard(widgets)]);
      if (method === 'GET' && path === '/v1/dashboards/d1') return data(200, dashboard(widgets));
      if (path === '/v1/analytics/board') return data(200, { rows: boardRows, scoped: false });
      if (path === '/v1/analytics/summary') return data(200, { collection: 'Task', now: 0, backlog: 0 });
      return apiErr(404, 'NOT_FOUND', 'no');
    });
    const row = await screen.findByText('Pick me');
    await userEvent.click(row);
    await waitFor(() => expect(screen.getByTestId('clear-selection')).toBeTruthy());
    expect(screen.getByTestId('clear-selection').textContent).toContain('1');
  });
});
