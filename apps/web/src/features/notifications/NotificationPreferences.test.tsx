// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PreferenceMatrixRow } from '../../lib/api-hooks';

const saveMutate = vi.fn();

let prefsReturn: {
  data: { items: PreferenceMatrixRow[] } | undefined;
  isLoading: boolean;
  isError: boolean;
};

vi.mock('../../lib/api-hooks', () => ({
  NOTIFICATION_CHANNELS: ['email', 'push'],
  useNotificationPreferences: () => prefsReturn,
  useUpdateNotificationPreferences: () => ({
    mutate: saveMutate,
    isPending: false,
    isError: false,
  }),
}));

import { NotificationPreferences } from './NotificationPreferences';

const matrix: PreferenceMatrixRow[] = [
  // Required — always-on, non-mutable.
  { category: 'security_account', channel: 'email', enabled: true, required: true },
  { category: 'security_account', channel: 'push', enabled: true, required: true },
  // Optional — toggleable.
  { category: 'promotional', channel: 'email', enabled: true, required: false },
  { category: 'promotional', channel: 'push', enabled: false, required: false },
];

afterEach(cleanup);
beforeEach(() => {
  saveMutate.mockClear();
  prefsReturn = { data: { items: matrix }, isLoading: false, isError: false };
});

describe('NotificationPreferences (033)', () => {
  it('shows a loading state', () => {
    prefsReturn = { data: undefined, isLoading: true, isError: false };
    render(<NotificationPreferences />);
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('shows an error alert when the matrix fails', () => {
    prefsReturn = { data: undefined, isLoading: false, isError: true };
    render(<NotificationPreferences />);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('renders the per-category × per-channel matrix', () => {
    render(<NotificationPreferences />);
    expect(screen.getByText('Security & account')).toBeTruthy();
    expect(screen.getByText('Promotional')).toBeTruthy();
    expect(screen.getByRole('switch', { name: /Email — Security & account/ })).toBeTruthy();
    expect(screen.getByRole('switch', { name: /Push — Promotional/ })).toBeTruthy();
  });

  it('renders a REQUIRED category as always-on and disabled (cannot be muted)', () => {
    render(<NotificationPreferences />);
    const required = screen.getByRole('switch', {
      name: /Email — Security & account/,
    }) as HTMLInputElement;
    expect(required.checked).toBe(true);
    expect(required.disabled).toBe(true);
  });

  it('does not let a required category be toggled off', () => {
    render(<NotificationPreferences />);
    const required = screen.getByRole('switch', {
      name: /Email — Security & account/,
    }) as HTMLInputElement;
    fireEvent.click(required);
    // disabled inputs never fire change; it stays on and save remains unavailable.
    expect(required.checked).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('toggling an optional category and saving PUTs only the changed pair', () => {
    render(<NotificationPreferences />);
    const optional = screen.getByRole('switch', {
      name: /Email — Promotional/,
    }) as HTMLInputElement;
    expect(optional.disabled).toBe(false);
    // Mute promotional email (was on → off).
    fireEvent.click(optional);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(saveMutate).toHaveBeenCalledTimes(1);
    expect(saveMutate).toHaveBeenCalledWith([
      { category: 'promotional', channel: 'email', enabled: false },
    ]);
  });

  it('disables save until something optional changes', () => {
    render(<NotificationPreferences />);
    expect(
      (screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
