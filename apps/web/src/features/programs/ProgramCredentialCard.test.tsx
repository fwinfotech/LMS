// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProgramCredentialView } from '../../lib/api-hooks';
import { ProgramCredentialCard } from './ProgramCredentialCard';

afterEach(cleanup);

const credential: ProgramCredentialView = {
  id: 'cred-1',
  programId: 'p-1',
  serial: 'abc123def456',
  issuedAt: '2026-01-15T00:00:00.000Z',
};

describe('ProgramCredentialCard (051 latched completion certificate)', () => {
  it('renders the program title, the serial, and a public verify link', () => {
    render(<ProgramCredentialCard credential={credential} title="Full-Stack Path" />);
    expect(screen.getByText('Full-Stack Path')).toBeTruthy();
    expect(screen.getByText('PROGRAM CERTIFICATE')).toBeTruthy();
    expect(screen.getByText('abc123def456')).toBeTruthy();
    const verify = screen.getByRole('link', { name: /Verify credential/ });
    expect(verify.getAttribute('href')).toBe('/v1/program-credentials/verify?serial=abc123def456');
    expect(verify.getAttribute('target')).toBe('_blank');
  });
});
