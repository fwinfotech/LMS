import { screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { testAccount } from '../../test/msw';
import { BillingPage } from './index';

/**
 * T058 — the billing seam stub (FR-027/SC-010). The placeholder renders so the console is
 * complete and not misleading before feature 015 lands.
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

it('renders the billing seam placeholder', () => {
  signIn();
  renderPage(<BillingPage />, { route: '/billing' });
  expect(screen.getByRole('heading', { name: 'Billing' })).toBeInTheDocument();
  expect(screen.getByTestId('billing-placeholder')).toHaveTextContent('billing feature ships');
});
