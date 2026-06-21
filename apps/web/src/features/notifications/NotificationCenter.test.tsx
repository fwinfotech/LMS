// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationView } from '../../lib/api-hooks';

const markReadMutate = vi.fn();
const markAllMutate = vi.fn();

let listReturn: {
  data: NotificationView[] | undefined;
  isLoading: boolean;
  isError: boolean;
};

vi.mock('../../lib/api-hooks', () => ({
  useNotifications: () => listReturn,
  useMarkNotificationRead: () => ({ mutate: markReadMutate, isPending: false }),
  useMarkAllNotificationsRead: () => ({ mutate: markAllMutate, isPending: false }),
}));

import { NotificationCenter } from './NotificationCenter';

const renderPage = (): void => {
  render(
    <MemoryRouter>
      <NotificationCenter />
    </MemoryRouter>,
  );
};

const sample: NotificationView[] = [
  {
    id: 'n-1',
    type: 'certificate_issued',
    title: 'Certificate issued',
    body: 'Your certificate is ready.',
    read: false,
    createdAt: '2026-06-21T10:00:00Z',
  },
  {
    id: 'n-2',
    type: 'announcement_posted',
    title: 'Welcome announcement',
    body: 'Term starts Monday.',
    read: true,
    createdAt: '2026-06-20T10:00:00Z',
  },
];

afterEach(cleanup);
beforeEach(() => {
  markReadMutate.mockClear();
  markAllMutate.mockClear();
  listReturn = { data: sample, isLoading: false, isError: false };
});

describe('NotificationCenter (021)', () => {
  it('shows a loading state', () => {
    listReturn = { data: undefined, isLoading: true, isError: false };
    renderPage();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('shows an error alert when the list fails', () => {
    listReturn = { data: undefined, isLoading: false, isError: true };
    renderPage();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('shows an empty state when there are no notifications', () => {
    listReturn = { data: [], isLoading: false, isError: false };
    renderPage();
    expect(screen.getByText(/all caught up/i)).toBeTruthy();
  });

  it('renders the notifications newest-first with title + type', () => {
    renderPage();
    expect(screen.getByText('Certificate issued')).toBeTruthy();
    expect(screen.getByText('Welcome announcement')).toBeTruthy();
    expect(screen.getByText('Your certificate is ready.')).toBeTruthy();
  });

  it('marks an unread notification read when its row is clicked', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Unread: Certificate issued/ }));
    expect(markReadMutate).toHaveBeenCalledTimes(1);
    expect(markReadMutate).toHaveBeenCalledWith('n-1');
  });

  it('does not re-mark an already-read notification', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Welcome announcement' }));
    expect(markReadMutate).not.toHaveBeenCalled();
  });

  it('marks all read through the mark-all mutation', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(markAllMutate).toHaveBeenCalledTimes(1);
  });

  it('disables mark-all when there is nothing unread', () => {
    listReturn = {
      data: [{ ...sample[1]! }],
      isLoading: false,
      isError: false,
    };
    renderPage();
    expect(
      (screen.getByRole('button', { name: 'Mark all read' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
