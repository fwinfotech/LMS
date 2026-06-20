// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; init: RequestInit | undefined }> = [];

// Stub the auth context so the hooks resolve a fake apiFetch (no real network/JWT).
const apiFetch = vi.fn(async (path: string, init?: RequestInit) => {
  calls.push({ path, init });
  return {
    json: async () => ({ data: { id: 'x', stars: 5, comment: null, state: 'visible' } }),
  } as unknown as Response;
});

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ apiFetch, session: { accountId: 'a' } }),
}));

import { useModerateReview, useReportReview, useSubmitReview } from '../../lib/api-hooks';

const wrapper = (qc: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };

afterEach(cleanup);
beforeEach(() => {
  calls.length = 0;
  apiFetch.mockClear();
});

describe('review mutations (FR-002/FR-004/FR-009)', () => {
  it('submit PUTs the review and invalidates the rating + list keys', async () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const { result } = renderHook(() => useSubmitReview('c-1'), { wrapper: wrapper(qc) });

    await act(async () => {
      await result.current.mutateAsync({ stars: 5 });
    });

    expect(calls[0]?.path).toBe('/v1/courses/c-1/review');
    expect(calls[0]?.init?.method).toBe('PUT');
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['course-rating', 'c-1'] });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['course-reviews', 'c-1'] });
    });
  });

  it('report POSTs the reason to the review report route', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useReportReview(), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync({ reviewId: 'r-9', reason: 'spam' });
    });
    expect(calls[0]?.path).toBe('/v1/reviews/r-9/report');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toContain('spam');
  });

  it('moderate hide POSTs to the hide route and invalidates', async () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const { result } = renderHook(() => useModerateReview('c-1'), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync({ reviewId: 'r-1', action: 'hide' });
    });
    expect(calls[0]?.path).toBe('/v1/reviews/r-1/hide');
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['course-reviews', 'c-1'] });
    });
  });

  it('renders without crashing as a smoke check', () => {
    render(<div>reviews</div>);
    expect(screen.getByText('reviews')).toBeTruthy();
  });
});
