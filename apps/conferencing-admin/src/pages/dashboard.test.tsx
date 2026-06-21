import type { OrgRole } from '@repo/conferencing-domain';
import { screen } from '@testing-library/react';
import { HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../hooks/use-auth';
import i18n from '../i18n';
import { http, server, testAccount, testDashboard } from '../test/msw';
import { renderPage } from '../test/render';
import { DashboardPage } from './dashboard';

/**
 * T057 — the composed org dashboard (US2). RTL + typed MSW: counts + recent activity +
 * health band + checklist summary render and link to the compliance section; the unsigned
 * shell is a pure service-status view (no org request fires).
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

function healthHandler() {
  return http.get('/health', () =>
    HttpResponse.json({ status: 'ok', time: '2026-06-13T00:00:00.000Z' }),
  );
}

it('renders counts, health band, checklist summary, and recent activity', async () => {
  signIn('OWNER');
  server.use(
    healthHandler(),
    http.get('/orgs/{orgId}/admin/dashboard', ({ response }) =>
      response(200).json(testDashboard()),
    ),
  );
  renderPage(<DashboardPage />, { route: '/' });

  expect(await screen.findByTestId('dashboard-count-members')).toHaveTextContent('12');
  expect(screen.getByTestId('dashboard-health')).toHaveTextContent('Good');
  expect(screen.getByTestId('dashboard-checklist-summary')).toHaveTextContent('need attention');
  expect(screen.getByTestId('dashboard-activity-table')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View compliance' })).toHaveAttribute(
    'href',
    '/compliance',
  );
});

it('is a pure service-status view when not signed in (no org request)', async () => {
  // Only /health is handled; with onUnhandledRequest: 'error' a stray dashboard
  // request would fail the test. The unsigned shell must not fire one.
  server.use(healthHandler());
  renderPage(<DashboardPage />, { route: '/' });

  expect(await screen.findByText(/API healthy/)).toBeInTheDocument();
  expect(screen.queryByTestId('dashboard-count-members')).not.toBeInTheDocument();
});
