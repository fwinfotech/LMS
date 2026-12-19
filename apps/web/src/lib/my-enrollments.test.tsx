// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// GET /v1/me/enrollments answers with a bare array inside the { data } envelope.
const enrollment = {
  id: 'e1',
  courseId: 'c1',
  learnerId: 'l1',
  status: 'active',
  enrolledAt: '2026-12-19T00:00:00.000Z',
};
const apiFetch = vi.fn(
  async () => ({ json: async () => ({ data: [enrollment], meta: {} }) }) as unknown as Response,
);

vi.mock('./auth', () => ({
  useAuth: () => ({ apiFetch, session: { accountId: 'a' } }),
}));

import { useMyEnrollments } from './api-hooks';

afterEach(cleanup);

describe('useMyEnrollments', () => {
  it('exposes the API array as { items } for the dashboard, catalog and programs screens', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useMyEnrollments(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiFetch).toHaveBeenCalledWith('/v1/me/enrollments', undefined);
    expect(result.current.data?.items).toEqual([enrollment]);
  });
});
