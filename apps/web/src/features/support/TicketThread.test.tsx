// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TicketThread as TicketThreadView } from '../../lib/api-hooks';

const replyMutate = vi.fn();

let threadReturn: {
  data: TicketThreadView | undefined;
  isLoading: boolean;
  isError: boolean;
};

vi.mock('../../lib/api-hooks', () => ({
  useTicketThread: () => threadReturn,
  useReplyToTicket: () => ({ mutate: replyMutate, isPending: false, isError: false }),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useParams: () => ({ ticketId: 't-1' }) };
});

import { TicketThread } from './TicketThread';

const renderPage = (): void => {
  render(
    <MemoryRouter>
      <TicketThread />
    </MemoryRouter>,
  );
};

const baseTicket = {
  id: 't-1',
  tenantId: 'org-1',
  requesterId: 'me',
  subject: 'Cannot log in',
  description: 'I am locked out',
  category: 'account' as const,
  status: 'open' as const,
  assigneeId: null,
  openedAt: '2026-02-01T00:00:00Z',
  lastActivityAt: '2026-02-02T00:00:00Z',
};

afterEach(cleanup);
beforeEach(() => {
  replyMutate.mockClear();
  threadReturn = { data: undefined, isLoading: false, isError: false };
});

describe('TicketThread (054)', () => {
  it('shows a loading state', () => {
    threadReturn = { data: undefined, isLoading: true, isError: false };
    renderPage();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('shows a forbidden / not-found state on error (own-ticket-only)', () => {
    threadReturn = { data: undefined, isLoading: false, isError: true };
    renderPage();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/don’t have access to this ticket/i)).toBeTruthy();
  });

  it('renders both requester and staff messages in the thread', () => {
    threadReturn = {
      data: {
        ticket: baseTicket,
        replies: [
          {
            id: 'r-1',
            tenantId: 'org-1',
            ticketId: 't-1',
            authorId: 'me',
            authorRole: 'requester',
            body: 'Please help',
            createdAt: '2026-02-01T01:00:00Z',
          },
          {
            id: 'r-2',
            tenantId: 'org-1',
            ticketId: 't-1',
            authorId: 'agent',
            authorRole: 'staff',
            body: 'We are on it',
            createdAt: '2026-02-01T02:00:00Z',
          },
        ],
      },
      isLoading: false,
      isError: false,
    };
    renderPage();
    expect(screen.getByText('Please help')).toBeTruthy();
    expect(screen.getByText('We are on it')).toBeTruthy();
    // Author roles are distinguished for the bubble styling.
    expect(document.querySelector('[data-author-role="requester"]')).toBeTruthy();
    expect(document.querySelector('[data-author-role="staff"]')).toBeTruthy();
  });

  it('sends a reply through the reply mutation', () => {
    threadReturn = {
      data: { ticket: baseTicket, replies: [] },
      isLoading: false,
      isError: false,
    };
    renderPage();
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Thanks!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(replyMutate).toHaveBeenCalledTimes(1);
    expect(replyMutate.mock.calls[0]?.[0]).toBe('Thanks!');
  });

  it('hides the reply form on a closed ticket', () => {
    threadReturn = {
      data: { ticket: { ...baseTicket, status: 'closed' }, replies: [] },
      isLoading: false,
      isError: false,
    };
    renderPage();
    expect(screen.queryByRole('button', { name: 'Send reply' })).toBeNull();
    expect(screen.getByText('This ticket is closed.')).toBeTruthy();
  });
});
