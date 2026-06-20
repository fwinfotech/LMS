// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { InboxView } from './inbox-view';

const notif = (id: string, over: Record<string, unknown> = {}): HttpResponseLike['body'] => ({
  id,
  actorId: 'bob',
  kind: 'mention',
  importance: 'normal',
  channel: 'in_app',
  status: 'pending',
  action: 'deliver',
  scheduledFor: null,
  reasons: ['delivered immediately'],
  summary: `notification ${id}`,
  sourceId: `task-${id}`,
  created: '2026-06-21T00:00:00.000Z',
  updated: '2026-06-21T00:00:00.000Z',
  ...over,
});

const mount = (handler: (m: string, p: string, b: unknown) => HttpResponseLike, onOpen?: (s: string) => void) =>
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <InboxView {...(onOpen ? { onOpen } : {})} />
    </RuntimeProvider>,
  );

describe('InboxView (T026)', () => {
  it('renders the list with the "why fired" trace and the unread badge', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (path.startsWith('/v1/notifications/unread-count')) return data(200, { count: 1 });
      if (path.startsWith('/v1/notifications')) return data(200, [notif('1')]);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('notification 1')).toBeTruthy());
    expect(screen.getByTestId('inbox-trace').textContent).toMatch(/delivered immediately/);
    expect(screen.getByTestId('inbox-unread-badge').textContent).toBe('1');
  });

  it('calls the mark-read mutation when "Mark read" is clicked', async () => {
    const seen: string[] = [];
    const handler = (method: string, path: string): HttpResponseLike => {
      seen.push(`${method} ${path}`);
      if (path.startsWith('/v1/notifications/unread-count')) return data(200, { count: 1 });
      if (method === 'POST' && path.endsWith('/read')) return data(200, notif('1', { status: 'read' }));
      if (path.startsWith('/v1/notifications')) return data(200, [notif('1')]);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('Mark read')).toBeTruthy());
    fireEvent.click(screen.getByText('Mark read'));
    await waitFor(() => expect(seen.some((s) => s === 'POST /v1/notifications/1/read')).toBe(true));
  });

  it('invokes onOpen with the source id when "Open" is clicked', async () => {
    const onOpen = vi.fn();
    const handler = (method: string, path: string): HttpResponseLike => {
      if (path.startsWith('/v1/notifications/unread-count')) return data(200, { count: 0 });
      if (path.startsWith('/v1/notifications')) return data(200, [notif('1')]);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler, onOpen);
    await waitFor(() => expect(screen.getByText('Open')).toBeTruthy());
    fireEvent.click(screen.getByText('Open'));
    expect(onOpen).toHaveBeenCalledWith('task-1');
  });

  it('renders an error BANNER (never a blank screen) when the list fails', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (path.startsWith('/v1/notifications/unread-count')) return data(200, { count: 0 });
      if (path.startsWith('/v1/notifications')) return apiErr(500, 'INTERNAL', 'boom');
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  });

  it('shows an empty state when there are no notifications', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (path.startsWith('/v1/notifications/unread-count')) return data(200, { count: 0 });
      if (path.startsWith('/v1/notifications')) return data(200, []);
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText(/caught up/)).toBeTruthy());
  });
});
