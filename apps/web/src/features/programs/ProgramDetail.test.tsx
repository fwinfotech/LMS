// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProgramCredentialView, ProgramProgressView } from '../../lib/api-hooks';

const mutate = vi.fn();

// Per-test overridable hook returns.
let progressReturn: {
  data: ProgramProgressView | undefined;
  isLoading: boolean;
  isError: boolean;
  error?: Error;
};
let credentialsReturn: { data: ProgramCredentialView[] | undefined };

vi.mock('../../lib/api-hooks', () => ({
  useProgramProgress: () => progressReturn,
  useMyProgramCredentials: () => credentialsReturn,
  useMyEnrollments: () => ({ data: { items: [] } }),
  useCatalog: () => ({ data: { items: [{ id: 'p-1', title: 'Cloud Path', description: '' }] } }),
  useEnrollProgram: () => ({ mutate, isPending: false }),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useParams: () => ({ programId: 'p-1' }) };
});

import { ProgramDetail } from './ProgramDetail';

const renderDetail = (): void => {
  render(
    <MemoryRouter>
      <ProgramDetail />
    </MemoryRouter>,
  );
};

afterEach(cleanup);
beforeEach(() => {
  mutate.mockClear();
  progressReturn = { data: undefined, isLoading: false, isError: false };
  credentialsReturn = { data: [] };
});

describe('ProgramDetail (051)', () => {
  it('shows the enroll action when not enrolled (progress 403) and calls the mutation', () => {
    progressReturn = {
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('You are not enrolled in this program'),
    };
    renderDetail();
    expect(screen.getByText('Cloud Path')).toBeTruthy();
    const btn = screen.getByText('Enroll in program');
    fireEvent.click(btn);
    expect(mutate).toHaveBeenCalledWith('p-1');
  });

  it('shows composed progress for an enrolled learner', () => {
    progressReturn = {
      data: {
        percentage: 50,
        completedRequired: 1,
        totalRequired: 2,
        nextCourseId: null,
        earnedCompetencyIds: [],
      },
      isLoading: false,
      isError: false,
    };
    renderDetail();
    expect(screen.getByText('50% complete')).toBeTruthy();
    expect(screen.getByText('1 / 2 required courses')).toBeTruthy();
    // Not complete: no certificate.
    expect(screen.queryByText('PROGRAM CERTIFICATE')).toBeNull();
  });

  it('renders the program completion certificate once the credential is issued', () => {
    progressReturn = {
      data: {
        percentage: 100,
        completedRequired: 2,
        totalRequired: 2,
        nextCourseId: null,
        earnedCompetencyIds: [],
      },
      isLoading: false,
      isError: false,
    };
    credentialsReturn = {
      data: [
        { id: 'cr-1', programId: 'p-1', serial: 'serial-xyz', issuedAt: '2026-02-01T00:00:00Z' },
      ],
    };
    renderDetail();
    expect(screen.getByText('PROGRAM CERTIFICATE')).toBeTruthy();
    expect(screen.getByText('serial-xyz')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Verify credential/ }).getAttribute('href')).toBe(
      '/v1/program-credentials/verify?serial=serial-xyz',
    );
  });

  it('shows a loading state while progress is fetching', () => {
    progressReturn = { data: undefined, isLoading: true, isError: false };
    renderDetail();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });
});
