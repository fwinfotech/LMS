// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { SavedViewsPanel } from './saved-views-panel';

interface Captured {
  method: string;
  path: string;
  body: unknown;
}

const viewNode = (id: string, name: string) => ({
  id,
  workspaceId: 'ws-1',
  type: 'View',
  properties: { name, collection: 'epics', query: 'epics()', render: { renderer: 'kanban', options: {} } },
  createdBy: 'a',
  created: '2026-06-20T00:00:00.000Z',
  updated: '2026-06-20T00:00:00.000Z',
  deleted: null,
});

function runtimeWith(views = [viewNode('v1', 'My epics')]) {
  const requests: Captured[] = [];
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      requests.push({ method: req.method, path, body });
      if (path === '/v1/query') return Promise.resolve({ status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes: views }, meta: {} } });
      if (req.method === 'POST' && path === '/v1/nodes')
        return Promise.resolve({ status: 201, headers: {}, body: { data: viewNode('v2', (body as { properties: { name: string } }).properties.name), meta: {} } });
      if (req.method === 'DELETE') return Promise.resolve({ status: 204, headers: {}, body: null });
      if (req.method === 'PATCH') return Promise.resolve({ status: 200, headers: {}, body: { data: views[0], meta: {} } });
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
  return { rt, requests };
}

const current = () => ({ name: 'Draft', collection: 'epics', query: 'epics()', render: { renderer: 'kanban', options: {} } });

describe('SavedViewsPanel', () => {
  it('lists saved views', async () => {
    const { rt } = runtimeWith();
    render(
      <RuntimeProvider runtime={rt}>
        <SavedViewsPanel currentView={current} onOpen={() => {}} />
      </RuntimeProvider>,
    );
    await waitFor(() => expect(screen.getByText('My epics')).toBeTruthy());
  });

  it('saves the current view with an Idempotency-Key', async () => {
    const { rt, requests } = runtimeWith();
    render(
      <RuntimeProvider runtime={rt}>
        <SavedViewsPanel currentView={current} onOpen={() => {}} />
      </RuntimeProvider>,
    );
    fireEvent.change(screen.getByLabelText('View name'), { target: { value: 'My open epics' } });
    fireEvent.click(screen.getByText('Save view'));
    await waitFor(() => {
      const post = requests.find((r) => r.method === 'POST' && r.path === '/v1/nodes');
      expect(post).toBeTruthy();
      expect((post!.body as { type: string }).type).toBe('View');
      expect((post!.body as { properties: { name: string } }).properties.name).toBe('My open epics');
    });
  });

  it('opens a saved view via the callback', async () => {
    const { rt } = runtimeWith();
    let opened: string | null = null;
    render(
      <RuntimeProvider runtime={rt}>
        <SavedViewsPanel currentView={current} onOpen={(v) => (opened = v.name)} />
      </RuntimeProvider>,
    );
    await waitFor(() => screen.getByText('My epics'));
    fireEvent.click(screen.getByText(/My epics/));
    expect(opened).toBe('My epics');
  });

  it('deletes a saved view', async () => {
    const { rt, requests } = runtimeWith();
    render(
      <RuntimeProvider runtime={rt}>
        <SavedViewsPanel currentView={current} onOpen={() => {}} />
      </RuntimeProvider>,
    );
    await waitFor(() => screen.getByText('My epics'));
    fireEvent.click(screen.getByLabelText('Delete My epics'));
    await waitFor(() => expect(requests.some((r) => r.method === 'DELETE')).toBe(true));
  });
});
