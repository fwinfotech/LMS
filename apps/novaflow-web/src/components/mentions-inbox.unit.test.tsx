// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { MentionsInbox } from './mentions-inbox';

const comment = (id: string, body: string): HttpResponseLike['body'] => ({
  id,
  targetId: `task-${id}`,
  parentId: `task-${id}`,
  authorId: 'someone',
  resolved: false,
  bodyDocId: `doc-${id}`,
  body,
  created: '2026-06-20T00:00:00.000Z',
});

const mount = (handler: (m: string, p: string, b: unknown) => HttpResponseLike, onOpen?: (t: string) => void) =>
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <MentionsInbox {...(onOpen ? { onOpen } : {})} />
    </RuntimeProvider>,
  );

describe('MentionsInbox', () => {
  it('renders the newest-first list of comments mentioning the requester', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/mentions/inbox') return data(200, [comment('1', 'you were mentioned')]);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('you were mentioned')).toBeTruthy());
  });

  it('shows an empty state when there are no mentions', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/mentions/inbox') return data(200, []);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText(/haven’t been mentioned/)).toBeTruthy());
  });

  it('invokes onOpen with the source comment’s target when clicked', async () => {
    const onOpen = vi.fn();
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/mentions/inbox') return data(200, [comment('1', 'click me')]);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler, onOpen);
    await waitFor(() => expect(screen.getByText('click me')).toBeTruthy());
    fireEvent.click(screen.getByText('click me'));
    expect(onOpen).toHaveBeenCalledWith('task-1');
  });
});
