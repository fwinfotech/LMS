// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: { role: 'learner', tenantId: 't1' } }) }));
const productAccess = vi.fn(() => ({ data: undefined as { conferencing: boolean; workspace: boolean } | undefined }));
vi.mock('../lib/api-hooks', () => ({
  useUnreadCount: () => ({ data: { count: 0 } }),
  useProductAccess: () => productAccess(),
}));

import { Nav } from './nav';

const renderNav = () =>
  render(
    <MemoryRouter>
      <Nav />
    </MemoryRouter>,
  );

beforeEach(() => productAccess.mockReturnValue({ data: undefined }));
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

  it('hides Meetings + Workspace when there is no link and the flags are off (default)', () => {
    renderNav();
    expect(screen.queryByRole('group', { name: 'Meetings' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Workspace' })).toBeNull();
  });

  it('shows a pillar when the user is LINKED to that product (real signal, flags off)', () => {
    productAccess.mockReturnValue({ data: { conferencing: true, workspace: false } });
    renderNav();
    expect(screen.getByRole('group', { name: 'Meetings' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Meetings/ })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Workspace' })).toBeNull(); // not linked → hidden
  });

  it('the build flag still force-shows a pillar (dev/preview override) without a link', () => {
    vi.stubEnv('VITE_FEATURE_WORKSPACE', 'true');
    renderNav();
    expect(screen.getByRole('group', { name: 'Workspace' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Meetings' })).toBeNull();
  });
});
