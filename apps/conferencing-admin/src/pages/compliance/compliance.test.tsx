import type { OrgRole } from '@repo/conferencing-domain';
import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount, testCompliance } from '../../test/msw';
import { renderPage } from '../../test/render';
import { CompliancePage } from './index';

/**
 * T056 — the health-score + compliance checklist (US6). RTL + typed MSW: renders the score
 * + band (text), a PASS and an ATTENTION item with a non-color cue (label), and the
 * remediation link for the ATTENTION item.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function handler() {
  return http.get('/orgs/{orgId}/admin/compliance', ({ response }) =>
    response(200).json(testCompliance()),
  );
}

it('renders the score + band as text (not color-only)', async () => {
  signIn('OWNER');
  server.use(handler());
  renderPage(<CompliancePage />, { route: '/compliance' });

  expect(await screen.findByTestId('compliance-score')).toHaveTextContent('86/100');
  expect(screen.getByTestId('compliance-band')).toHaveTextContent('Good');
});

it('renders a PASS and an ATTENTION item with a non-color cue (label)', async () => {
  signIn('OWNER');
  server.use(handler());
  renderPage(<CompliancePage />, { route: '/compliance' });

  expect(await screen.findByTestId('compliance-status-retention.configured')).toHaveTextContent(
    'Pass',
  );
  expect(screen.getByTestId('compliance-status-mfa.privileged.enforced')).toHaveTextContent(
    'Needs attention',
  );
});

it('shows a remediation link for the ATTENTION item', async () => {
  signIn('OWNER');
  server.use(handler());
  renderPage(<CompliancePage />, { route: '/compliance' });

  const link = await screen.findByTestId('compliance-remediation-mfa.privileged.enforced');
  expect(link).toHaveAttribute('href', '/members');
  // A passing item carries no remediation link.
  expect(
    screen.queryByTestId('compliance-remediation-retention.configured'),
  ).not.toBeInTheDocument();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(handler());
  renderPage(<CompliancePage />, { route: '/compliance' });
  expect(await screen.findByRole('heading', { name: 'अनुपालन तत्परता' })).toBeInTheDocument();
});
