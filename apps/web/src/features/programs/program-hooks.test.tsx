// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; init: RequestInit | undefined }> = [];

const apiFetch = vi.fn(async (path: string, init?: RequestInit) => {
  calls.push({ path, init });
  return {
    json: async () => ({
      data: { id: 'e-1', programId: 'p-1', status: 'active', enrolledAt: '2026-01-01T00:00:00Z' },
    }),
  } as unknown as Response;
});

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ apiFetch, session: { accountId: 'a' } }),
}));

import { useEnrollProgram, useMyProgramCredentials, useProgramProgress } from '../../lib/api-hooks';

const wrapper = (qc: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };

afterEach(cleanup);
beforeEach(() => {
  calls.length = 0;
  apiFetch.mockClear();
});

describe('useMyProgramCredentials (051 GET /me/program-credentials)', () => {
  it('reads the learner program credentials', async () => {
    const qc = new QueryClient();
    renderHook(() => useMyProgramCredentials(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/me/program-credentials');
  });
});

describe('useProgramProgress (051 GET /programs/{id}/progress)', () => {
  it('reads the composed progress for the program id', async () => {
    const qc = new QueryClient();
    renderHook(() => useProgramProgress('p-9'), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/programs/p-9/progress');
  });

  it('is disabled for an empty program id (no request)', async () => {
    const qc = new QueryClient();
    renderHook(() => useProgramProgress(''), { wrapper: wrapper(qc) });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.length).toBe(0);
  });
});

describe('useEnrollProgram (051 POST /programs/{id}/enroll)', () => {
  it('POSTs to the program enroll endpoint with the program id', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useEnrollProgram(), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync('p-1');
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe('/v1/programs/p-1/enroll');
    expect(calls[0]?.init?.method).toBe('POST');
  });
});
