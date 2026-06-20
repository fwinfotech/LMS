// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; init: RequestInit | undefined }> = [];
const apiFetch = vi.fn(async (path: string, init?: RequestInit) => {
  calls.push({ path, init });
  return { json: async () => ({ data: { id: 'resp-1', body: 'thanks' } }) } as unknown as Response;
});

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ apiFetch, session: { accountId: 'a' } }),
}));

import { useModerateReview, useRespondToReview } from '../../lib/api-hooks';

const wrapper = (qc: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };

afterEach(cleanup);
beforeEach(() => {
  calls.length = 0;
  apiFetch.mockClear();
});

describe('moderation actions (FR-009/FR-011)', () => {
  it('respond POSTs the body to the response route and invalidates the list', async () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const { result } = renderHook(() => useRespondToReview('c-1'), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync({ reviewId: 'r-1', body: 'thanks for the feedback' });
    });
    expect(calls[0]?.path).toBe('/v1/reviews/r-1/response');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toContain('thanks for the feedback');
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['course-reviews', 'c-1'] });
    });
  });

  it('restore POSTs to the restore route', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useModerateReview('c-1'), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync({ reviewId: 'r-2', action: 'restore' });
    });
    expect(calls[0]?.path).toBe('/v1/reviews/r-2/restore');
  });
});
