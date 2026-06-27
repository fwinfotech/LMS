// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MyTicketRow } from '../../lib/api-hooks';

const openMutate = vi.fn();

let ticketsReturn: {
  data: MyTicketRow[] | undefined;
  isLoading: boolean;
  isError: boolean;
};

vi.mock('../../lib/api-hooks', () => ({
  useMyTickets: () => ticketsReturn,
  useOpenTicket: () => ({ mutate: openMutate, isPending: false, isError: false }),
  TICKET_CATEGORIES: ['account', 'billing', 'content', 'technical', 'other'],
}));

import { SupportTickets } from './SupportTickets';

const renderPage = (): void => {
  render(
    <MemoryRouter>
      <SupportTickets />
    </MemoryRouter>,
  );
};

afterEach(cleanup);
beforeEach(() => {
  openMutate.mockClear();
  ticketsReturn = { data: [], isLoading: false, isError: false };
});

describe('SupportTickets — my tickets (054)', () => {
  it('shows a loading state', () => {
    ticketsReturn = { data: undefined, isLoading: true, isError: false };
    renderPage();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('shows an error alert when the list fails', () => {
    ticketsReturn = { data: undefined, isLoading: false, isError: true };
    renderPage();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('shows an empty state when the member has no tickets', () => {
    renderPage();
    expect(screen.getByText(/haven’t opened any support tickets/i)).toBeTruthy();
  });

  it('lists only the member own tickets, each linking to its thread', () => {
    ticketsReturn = {
      data: [
        {
          id: 't-1',
          subject: 'Billing question',
          category: 'billing',
          status: 'open',
          lastActivityAt: '2026-02-01T00:00:00Z',
        },
        {
          id: 't-2',
          subject: 'Cannot log in',
          category: 'account',
          status: 'resolved',
          lastActivityAt: '2026-02-02T00:00:00Z',
        },
      ],
      isLoading: false,
      isError: false,
    };
    renderPage();
    expect(screen.getByRole('link', { name: /Billing question/ }).getAttribute('href')).toBe(
      '/support/t-1',
    );
    expect(screen.getByRole('link', { name: /Cannot log in/ }).getAttribute('href')).toBe(
      '/support/t-2',
    );
  });

  it('submits a new ticket through the open mutation', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'New ticket' }));
    fireEvent.change(screen.getByPlaceholderText('Brief summary'), {
      target: { value: 'Need help' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Tell us what’s happening/), {
      target: { value: 'Something is broken' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit ticket' }));
    expect(openMutate).toHaveBeenCalledTimes(1);
    expect(openMutate.mock.calls[0]?.[0]).toMatchObject({
      subject: 'Need help',
      description: 'Something is broken',
      category: 'account',
    });
  });
});
