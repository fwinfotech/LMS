import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount, testAnalyticsReport } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AnalyticsPractitionerPage } from './practitioner';

/**
 * T065 — US2 practitioner own-scope dashboard. The own-scope view renders; a suppressed point
 * shows the "not enough data" indicator (never a number).
 */
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

it('renders the own-scope practitioner report with a suppressed indicator', async () => {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'HOST' },
  });
  server.use(
    http.get('/orgs/{orgId}/analytics/practitioner', ({ response }) =>
      response(200).json(
        testAnalyticsReport({
          scope: `host:${testAccount().id}`,
          series: [
            {
              metricKey: 'noShow.rate',
              dimension: '_all',
              points: [{ date: '2026-06-13', suppressed: true }],
            },
          ],
          totals: [{ metricKey: 'noShow.rate', suppressed: true }],
        }),
      ),
    ),
  );
  renderPage(<AnalyticsPractitionerPage />, { route: '/analytics/practitioner' });

  expect(await screen.findByTestId('table-noShow.rate-_all')).toHaveTextContent('Not enough data');
  // a HOST does not see the org-wide host selector.
  expect(screen.queryByLabelText('Practitioner')).not.toBeInTheDocument();
});

it('an Owner/Admin sees the host selector', async () => {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'ADMIN' },
  });
  server.use(
    http.get('/orgs/{orgId}/analytics/practitioner', ({ response }) =>
      response(200).json(testAnalyticsReport()),
    ),
  );
  renderPage(<AnalyticsPractitionerPage />, { route: '/analytics/practitioner' });
  expect(await screen.findByLabelText('Practitioner')).toBeInTheDocument();
});
