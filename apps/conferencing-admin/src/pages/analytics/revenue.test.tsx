import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount, testAnalyticsReport } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AnalyticsRevenuePage } from './revenue';

/**
 * T066 — US3 revenue dashboard. Revenue aggregates render for a billing-permitted role; the page
 * is restricted (UI gate) for a non-billing role (HOST) — no revenue request fires.
 */
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

it('renders revenue aggregates for a billing-permitted role (ADMIN)', async () => {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'ADMIN' },
  });
  server.use(
    http.get('/orgs/{orgId}/analytics/revenue', ({ response }) =>
      response(200).json(
        testAnalyticsReport({
          series: [
            {
              metricKey: 'revenue.perActiveSeat',
              dimension: '_all',
              points: [{ date: '2026-06-13', value: 1000 }],
            },
          ],
          totals: [{ metricKey: 'revenue.perActiveSeat', value: 1000 }],
        }),
      ),
    ),
  );
  renderPage(<AnalyticsRevenuePage />, { route: '/analytics/revenue' });
  expect(await screen.findByTestId('total-revenue.perActiveSeat')).toHaveTextContent('1,000');
});

it('is restricted for a non-billing role (HOST) — no revenue request fires', async () => {
  // onUnhandledRequest: 'error' means a stray revenue request would fail; the UI gate prevents it.
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'HOST' },
  });
  renderPage(<AnalyticsRevenuePage />, { route: '/analytics/revenue' });
  expect(await screen.findByTestId('revenue-restricted')).toBeInTheDocument();
  expect(screen.queryByTestId('analytics-totals')).not.toBeInTheDocument();
});
