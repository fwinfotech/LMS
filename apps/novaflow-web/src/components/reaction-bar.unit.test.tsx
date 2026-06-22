// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { ReactionBar } from './reaction-bar';

const mount = (handler: (m: string, p: string, b: unknown) => HttpResponseLike) =>
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <ReactionBar nodeId="task-1" />
    </RuntimeProvider>,
  );

describe('ReactionBar', () => {
  it('renders grouped reactions with counts and highlights the viewer’s own reaction', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/nodes/task-1/reactions') {
        return data(200, [{ emoji: '👍', count: 2, reactors: ['a', 'b'] }]);
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    // The viewer (accountId 'a') is a reactor → the chip is marked "(yours)".
    await waitFor(() => expect(screen.getByLabelText('👍 2 (yours)')).toBeTruthy());
  });

  it('clicking a quick-pick adds a reaction and refreshes', async () => {
    let added = false;
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'POST' && path === '/v1/nodes/task-1/reactions') {
        added = true;
        return { status: 201, headers: {}, body: { data: { id: 'e1', node: 'task-1', emoji: '🎉' }, meta: {} } };
      }
      if (method === 'GET' && path === '/v1/nodes/task-1/reactions') {
        return data(200, added ? [{ emoji: '🎉', count: 1, reactors: ['a'] }] : []);
      }
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByLabelText('React 🎉')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('React 🎉'));
    await waitFor(() => expect(screen.getByLabelText('🎉 1 (yours)')).toBeTruthy());
  });
});
