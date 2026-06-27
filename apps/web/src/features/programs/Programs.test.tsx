// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProgramCredentialView } from '../../lib/api-hooks';

let credentialsReturn: {
  data: ProgramCredentialView[] | undefined;
  isLoading: boolean;
  isError: boolean;
};

vi.mock('../../lib/api-hooks', () => ({
  useMyProgramCredentials: () => credentialsReturn,
  useCatalog: () => ({
    data: { items: [{ id: 'p-1', title: 'Data Engineering Path', description: '' }] },
  }),
}));

import { Programs } from './Programs';

const renderPage = (): void => {
  render(
    <MemoryRouter>
      <Programs />
    </MemoryRouter>,
  );
};

afterEach(cleanup);
beforeEach(() => {
  credentialsReturn = { data: [], isLoading: false, isError: false };
});

describe('Programs browse (051)', () => {
  it('shows a loading state', () => {
    credentialsReturn = { data: undefined, isLoading: true, isError: false };
    renderPage();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('shows an error alert when the program list fails', () => {
    credentialsReturn = { data: undefined, isLoading: false, isError: true };
    renderPage();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('shows an empty state when the learner has no programs', () => {
    renderPage();
    expect(screen.getByText(/No programs yet/)).toBeTruthy();
  });

  it('lists program tiles linking to their detail pages', () => {
    credentialsReturn = {
      data: [{ id: 'cr-1', programId: 'p-1', serial: 's1', issuedAt: '2026-01-01T00:00:00Z' }],
      isLoading: false,
      isError: false,
    };
    renderPage();
    expect(screen.getByText('Data Engineering Path')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Open program Data Engineering Path/ }).getAttribute('href'),
    ).toBe('/programs/p-1');
  });
});
