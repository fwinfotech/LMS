// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; init: RequestInit | undefined }> = [];

const apiFetch = vi.fn(async (path: string, init?: RequestInit) => {
  calls.push({ path, init });
  return {
    json: async () => ({ data: { count: 3, items: [] } }),
  } as unknown as Response;
});

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ apiFetch, session: { accountId: 'a' } }),
}));

import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationPreferences,
  useNotifications,
  useUnreadCount,
  useUpdateNotificationPreferences,
} from '../../lib/api-hooks';

const wrapper = (qc: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };

afterEach(cleanup);
beforeEach(() => {
  calls.length = 0;
  apiFetch.mockClear();
});

describe('notification center hooks (021)', () => {
  it('useNotifications lists newest-first with no filter by default', async () => {
    const qc = new QueryClient();
    renderHook(() => useNotifications(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/notifications');
  });

  it('useNotifications filters to unread-only when asked', async () => {
    const qc = new QueryClient();
    renderHook(() => useNotifications(true), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/notifications?unread=true');
  });

  it('useUnreadCount reads the count endpoint', async () => {
    const qc = new QueryClient();
    renderHook(() => useUnreadCount(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/notifications/unread-count');
  });

  it('useMarkNotificationRead POSTs the per-id read route', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useMarkNotificationRead(), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync('n-9');
    });
    expect(calls[0]?.path).toBe('/v1/notifications/n-9/read');
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('useMarkAllNotificationsRead POSTs the read-all route', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useMarkAllNotificationsRead(), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync();
    });
    expect(calls[0]?.path).toBe('/v1/notifications/read-all');
    expect(calls[0]?.init?.method).toBe('POST');
  });
});

describe('notification preferences hooks (033)', () => {
  it('useNotificationPreferences reads the preferences matrix', async () => {
    const qc = new QueryClient();
    renderHook(() => useNotificationPreferences(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/notifications/preferences');
  });

  it('useUpdateNotificationPreferences PUTs the named optional pairs', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useUpdateNotificationPreferences(), {
      wrapper: wrapper(qc),
    });
    await act(async () => {
      await result.current.mutateAsync([
        { category: 'promotional', channel: 'email', enabled: false },
      ]);
    });
    expect(calls[0]?.path).toBe('/v1/notifications/preferences');
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({
      items: [{ category: 'promotional', channel: 'email', enabled: false }],
    });
  });
});
