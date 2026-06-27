// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; init: RequestInit | undefined }> = [];

const apiFetch = vi.fn(async (path: string, init?: RequestInit) => {
  calls.push({ path, init });
  return {
    json: async () => ({ data: { ok: true } }),
  } as unknown as Response;
});

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ apiFetch, session: { accountId: 'a' } }),
}));

import {
  useDismissOnboarding,
  useHelpArticle,
  useHelpArticles,
  useMyTickets,
  useOnboardingChecklist,
  useOpenTicket,
  useReplyToTicket,
  useSubmitFeedback,
  useTicketThread,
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

describe('help hooks (054 help routes)', () => {
  it('useHelpArticles lists with no query when search is empty', async () => {
    const qc = new QueryClient();
    renderHook(() => useHelpArticles(''), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/help/articles');
  });

  it('useHelpArticles encodes the search term and category filter', async () => {
    const qc = new QueryClient();
    renderHook(() => useHelpArticles('reset password', 'cat-1'), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/help/articles?q=reset+password&categoryId=cat-1');
  });

  it('useHelpArticle reads one article by id or slug', async () => {
    const qc = new QueryClient();
    renderHook(() => useHelpArticle('getting-started'), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/help/articles/getting-started');
  });
});

describe('ticket hooks (054 support routes — requester-scoped)', () => {
  it('useMyTickets reads ONLY the requester own tickets', async () => {
    const qc = new QueryClient();
    renderHook(() => useMyTickets(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/support/tickets/mine');
  });

  it('useMyTickets applies a status filter', async () => {
    const qc = new QueryClient();
    renderHook(() => useMyTickets('open'), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/support/tickets/mine?status=open');
  });

  it('useTicketThread reads a single ticket thread by id', async () => {
    const qc = new QueryClient();
    renderHook(() => useTicketThread('t-9'), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/support/tickets/t-9');
  });

  it('useOpenTicket POSTs a new ticket', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useOpenTicket(), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync({
        subject: 'Help',
        description: 'Body',
        category: 'account',
      });
    });
    expect(calls[0]?.path).toBe('/v1/support/tickets');
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('useReplyToTicket POSTs a reply to the owning ticket', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useReplyToTicket('t-1'), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync('thanks');
    });
    expect(calls[0]?.path).toBe('/v1/support/tickets/t-1/replies');
    expect(calls[0]?.init?.method).toBe('POST');
  });
});

describe('onboarding & feedback hooks (054)', () => {
  it('useOnboardingChecklist reads the derived checklist', async () => {
    const qc = new QueryClient();
    renderHook(() => useOnboardingChecklist(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/onboarding/checklist');
  });

  it('useDismissOnboarding POSTs the dismiss action', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useDismissOnboarding(), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync();
    });
    expect(calls[0]?.path).toBe('/v1/onboarding/checklist/dismiss');
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('useSubmitFeedback POSTs a feedback item', async () => {
    const qc = new QueryClient();
    const { result } = renderHook(() => useSubmitFeedback(), { wrapper: wrapper(qc) });
    await act(async () => {
      await result.current.mutateAsync({ kind: 'praise', message: 'great' });
    });
    expect(calls[0]?.path).toBe('/v1/feedback');
    expect(calls[0]?.init?.method).toBe('POST');
  });
});
