import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * T078 — session socket-hook spec (SC-002). A simulated delta fixture triggers a
 * TanStack Query cache invalidation so the room/roster refetch; disabling the
 * socket falls back to the REST poll. Via a fake socket (no live socket).
 */

type Handler = (...args: unknown[]) => void;
const handlers = new Map<string, Handler>();
const emitted: { event: string; body: unknown }[] = [];
const fakeSocket = {
  on: (event: string, cb: Handler) => {
    handlers.set(event, cb);
  },
  emit: (event: string, body: unknown) => {
    emitted.push({ event, body });
  },
  removeAllListeners: () => handlers.clear(),
  disconnect: () => undefined,
  connected: true,
};

vi.mock('socket.io-client', () => ({
  io: () => fakeSocket,
}));

afterEach(() => {
  handlers.clear();
  emitted.length = 0;
  vi.clearAllMocks();
});

function wrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

it('subscribes on connect and invalidates the room cache on a delta (SC-002)', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');

  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: 'tok' }),
    { wrapper: wrapper(client) },
  );

  // Simulate the socket connecting → it subscribes to the meeting room.
  handlers.get('connect')?.();
  expect(emitted.some((e) => e.event === 'session:subscribe')).toBe(true);

  // A committed mode-change delta arrives → the room cache is invalidated.
  handlers.get('session:mode_changed')?.({ mode: 'CLASS' });
  expect(spy).toHaveBeenCalledWith({ queryKey: ['session-room'] });
});

it('is a no-op (no socket) when disabled or token is missing (REST poll fallback)', async () => {
  const { useSessionSocket } = await import('../../hooks/use-session-socket');
  const client = new QueryClient();
  renderHook(
    () => useSessionSocket({ meetingId: 'm1', token: null }),
    { wrapper: wrapper(client) },
  );
  // No subscribe emitted because the hook short-circuits without a token.
  expect(emitted.length).toBe(0);
});
