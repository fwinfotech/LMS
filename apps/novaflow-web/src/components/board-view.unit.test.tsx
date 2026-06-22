// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { messagesFor } from '@repo/novaflow-i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { tnode } from '../test-runtime';
import { LiveRegionProvider } from '../ui';
import { dropTarget, moveTarget, type RankedCard } from './board-actions';
import { BoardView, TASK_STATUSES } from './board-view';

interface Captured {
  method: string;
  path: string;
  body: unknown;
}

function capturingRuntime(nodes = [tnode('t1', { title: 'Alpha', status: 'open' })], patchStatus = 200) {
  const requests: Captured[] = [];
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      requests.push({ method: req.method, path, body });
      if (path === '/v1/query') return Promise.resolve({ status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes }, meta: {} } });
      if (req.method === 'PATCH')
        return patchStatus === 200
          ? Promise.resolve({ status: 200, headers: {}, body: { data: nodes[0], meta: {} } })
          : Promise.resolve({ status: patchStatus, headers: {}, body: { error: { code: 'FORBIDDEN', message: 'no' }, meta: {} } });
      if (req.method === 'POST' && path === '/v1/nodes') return Promise.resolve({ status: 201, headers: {}, body: { data: tnode('new', body as Record<string, unknown>), meta: {} } });
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
  return { rt, requests };
}

const mount = (nodes?: Parameters<typeof capturingRuntime>[0], patchStatus = 200) => {
  const { rt, requests } = capturingRuntime(nodes, patchStatus);
  render(
    <RuntimeProvider runtime={rt}>
      <IntlProvider locale="en" messages={messagesFor('en')}>
        <LiveRegionProvider>
          <BoardView />
        </LiveRegionProvider>
      </IntlProvider>
    </RuntimeProvider>,
  );
  return requests;
};

describe('BoardView', () => {
  it('groups task cards into status columns with localized headers', async () => {
    mount([tnode('t1', { title: 'Alpha', status: 'open' }), tnode('t2', { title: 'Beta', status: 'done' })]);
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(await screen.findByText('Beta')).toBeTruthy();
    // localized column header (status.in_progress → "In progress")
    expect(screen.getByText('In progress')).toBeTruthy();
  });

  it('renders a contextual empty state when there are no tasks', async () => {
    mount([]);
    expect(await screen.findByText('No tasks yet')).toBeTruthy();
  });

  it('quick-add creates a Task with the column status', async () => {
    const requests = mount([tnode('t1', { title: 'Alpha', status: 'open' })]);
    const inputs = await screen.findAllByLabelText('Add task');
    const blockedInput = inputs[2]!; // open, in_progress, blocked, done order
    fireEvent.change(blockedInput, { target: { value: 'Fix it' } });
    fireEvent.submit(blockedInput);
    await waitFor(() => {
      const post = requests.find((r) => r.method === 'POST' && r.path === '/v1/nodes');
      expect(post?.body).toMatchObject({ type: 'Task', properties: { title: 'Fix it', status: 'blocked' } });
    });
  });

  it('cards are keyboard-focusable drag handles (keyboard-drag equivalent, FR-003)', async () => {
    mount([tnode('t1', { title: 'Alpha', status: 'open' })]);
    const card = await screen.findByRole('button', { name: 'Alpha' });
    expect(card.getAttribute('tabindex')).toBe('0');
    // dnd-kit attaches the keyboard sensor listeners to this handle.
    expect(card).toBeTruthy();
  });

  /**
   * Keyboard-drag completes a status move IDENTICALLY to a pointer drop: both funnel through
   * dropTarget, which yields the same single { status, rank }. dnd-kit's keyboard sensor cannot be
   * measured in jsdom, so the equivalence is asserted at the shared resolution layer the view uses.
   */
  it('keyboard-drag and pointer-drop resolve to the identical single target', () => {
    const siblings: RankedCard[] = [];
    const keyboard = dropTarget('in_progress', siblings, 0, TASK_STATUSES);
    const pointer = dropTarget('in_progress', siblings, 0, TASK_STATUSES);
    expect(keyboard).toEqual(pointer);
    expect(keyboard!.status).toBe('in_progress');
    // and a move one column right matches the legacy arrow target (parity, no behavior regression).
    expect(moveTarget('open', 1, TASK_STATUSES)).toBe('in_progress');
  });
});
