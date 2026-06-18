// @vitest-environment jsdom
import type { Transport } from '@novaflow/api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { tnode } from '../test-runtime';
import { BoardView } from './board-view';

interface Captured {
  method: string;
  path: string;
  body: unknown;
}

/** Transport capturing requests; answers query/patch/create so mutations resolve. */
function capturingRuntime(nodes = [tnode('t1', { title: 'Alpha', status: 'open' })]) {
  const requests: Captured[] = [];
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      requests.push({ method: req.method, path, body });
      if (path === '/v1/query') return Promise.resolve({ status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes }, meta: {} } });
      if (req.method === 'PATCH') return Promise.resolve({ status: 200, headers: {}, body: { data: nodes[0], meta: {} } });
      if (req.method === 'POST' && path === '/v1/nodes') return Promise.resolve({ status: 201, headers: {}, body: { data: tnode('new', body as Record<string, unknown>), meta: {} } });
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
  return { rt, requests };
}

const mount = (nodes?: Parameters<typeof capturingRuntime>[0]) => {
  const { rt, requests } = capturingRuntime(nodes);
  render(
    <RuntimeProvider runtime={rt}>
      <BoardView />
    </RuntimeProvider>,
  );
  return requests;
};

describe('BoardView', () => {
  it('groups task cards into status columns', async () => {
    mount([tnode('t1', { title: 'Alpha', status: 'open' }), tnode('t2', { title: 'Beta', status: 'done' })]);
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(await screen.findByText('Beta')).toBeTruthy();
    expect(screen.getByText('in_progress')).toBeTruthy();
  });

  it('renders declared columns with a quick-add even when empty', async () => {
    mount([]);
    expect(await screen.findByLabelText('Add task to open')).toBeTruthy();
    expect(screen.getByLabelText('Add task to done')).toBeTruthy();
  });

  it('moving a card right issues one PATCH to the next status', async () => {
    const requests = mount([tnode('t1', { title: 'Alpha', status: 'open' })]);
    fireEvent.click(await screen.findByLabelText('Move "Alpha" right'));
    await waitFor(() => {
      const patch = requests.find((r) => r.method === 'PATCH' && r.path === '/v1/nodes/t1');
      expect(patch?.body).toEqual({ properties: { status: 'in_progress' } });
    });
  });

  it('quick-add creates a Task with the column status', async () => {
    const requests = mount([]);
    const inputEl = await screen.findByLabelText('Add task to blocked');
    fireEvent.change(inputEl, { target: { value: 'Fix it' } });
    fireEvent.submit(inputEl);
    await waitFor(() => {
      const post = requests.find((r) => r.method === 'POST' && r.path === '/v1/nodes');
      expect(post?.body).toMatchObject({ type: 'Task', properties: { title: 'Fix it', status: 'blocked' } });
    });
  });
});
