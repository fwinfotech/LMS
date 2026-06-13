import { screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { testAccount } from '../../test/msw';
import { BrandingPage } from './index';

/**
 * T058 — the branding seam stub (FR-027/SC-010). The placeholder renders so the console is
 * complete and not misleading before feature 017 lands.
 */

afterEach(() => {
  clearSession();
  void i18n.changeLanguage('en');
});

function signIn() {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'c1d054a0-0000-4000-8000-00000000000b', role: 'OWNER' },
  });
}

it('renders the branding seam placeholder', () => {
  signIn();
  renderPage(<BrandingPage />, { route: '/branding' });
  expect(screen.getByRole('heading', { name: 'Branding' })).toBeInTheDocument();
  expect(screen.getByTestId('branding-placeholder')).toHaveTextContent('branding feature ships');
});
