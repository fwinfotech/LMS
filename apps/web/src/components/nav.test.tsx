// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: { role: 'learner', tenantId: 't1' } }) }));
vi.mock('../lib/api-hooks', () => ({ useUnreadCount: () => ({ data: { count: 0 } }) }));

import { Nav } from './nav';

const renderNav = () =>
  render(
    <MemoryRouter>
      <Nav />
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('Nav — product pillars (integration workstream D)', () => {
  it('always shows the Learn pillar entries', () => {
    renderNav();
    expect(screen.getByText('Catalog')).toBeTruthy();
    expect(screen.getByText('Programs')).toBeTruthy();
  });

  it('hides Meetings + Workspace when their feature flags are off (default)', () => {
    renderNav();
    expect(screen.queryByRole('group', { name: 'Meetings' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Workspace' })).toBeNull();
  });

  it('shows the Meetings + Workspace pillars (with nav links) when the flags are on', () => {
    vi.stubEnv('VITE_FEATURE_MEETINGS', 'true');
    vi.stubEnv('VITE_FEATURE_WORKSPACE', 'true');
    renderNav();
    expect(screen.getByRole('group', { name: 'Meetings' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Workspace' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Meetings/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Workspace/ })).toBeTruthy();
  });
});
