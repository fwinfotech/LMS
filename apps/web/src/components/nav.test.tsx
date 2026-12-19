// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ session: { role: 'learner', tenantId: 't1' } }),
}));
vi.mock('../lib/api-hooks', () => ({
  useUnreadCount: () => ({ data: { count: 0 } }),
}));

import { Nav } from './nav';

const renderNav = () =>
  render(
    <MemoryRouter>
      <Nav />
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
});

describe('Nav', () => {
  it('shows the learner entries', () => {
    renderNav();
    expect(screen.getByText('Catalog')).toBeTruthy();
    expect(screen.getByText('Programs')).toBeTruthy();
    expect(screen.getByText('Certificates')).toBeTruthy();
  });

  it('hides staff-only entries from a learner', () => {
    renderNav();
    expect(screen.queryByText('Teach')).toBeNull();
  });
});
