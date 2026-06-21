import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import {
  http,
  server,
  testAccount,
  testAnalyticsReport,
  testEmptyAnalyticsReport,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { AnalyticsUsagePage } from './usage';

/**
 * T064 — US1 usage dashboard. Renders core metrics from mocked contract data; each chart has a
 * data table with the same numbers; the asOf badge is present; the range filter refetches; the
 * empty-range state shows.
 */
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signIn(role: 'OWNER' | 'ADMIN' = 'ADMIN') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

it('renders core metrics with an accessible data table + asOf badge', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/analytics/usage', ({ response }) =>
      response(200).json(testAnalyticsReport()),
    ),
  );
  renderPage(<AnalyticsUsagePage />, { route: '/analytics/usage' });

  // The data table is the source of truth — the same numbers as the chart.
  const table = await screen.findByTestId('table-meeting.held-_all');
  expect(table).toHaveTextContent('12');
  expect(table).toHaveTextContent('8');
  expect(screen.getByTestId('analytics-asof')).toHaveTextContent(/Data as of/);
  // The totals table carries the roll-up.
  expect(screen.getByTestId('total-meeting.held')).toHaveTextContent('20');
});

it('shows the suppressed indicator (never a number) for a small cohort', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/analytics/usage', ({ response }) =>
      response(200).json(testAnalyticsReport()),
    ),
  );
  renderPage(<AnalyticsUsagePage />, { route: '/analytics/usage' });

  const noShowTable = await screen.findByTestId('table-noShow.rate-_all');
  expect(noShowTable).toHaveTextContent('Not enough data');
});

it('the range filter refetches over the new range', async () => {
  signIn();
  let lastPreset = '';
  server.use(
    http.get('/orgs/{orgId}/analytics/usage', ({ request, response }) => {
      lastPreset = new URL(request.url).searchParams.get('preset') ?? '';
      return response(200).json(testAnalyticsReport());
    }),
  );
  renderPage(<AnalyticsUsagePage />, { route: '/analytics/usage' });
  await screen.findByTestId('table-meeting.held-_all');

  fireEvent.change(screen.getByLabelText('Date range'), { target: { value: 'last7' } });
  await waitFor(() => expect(lastPreset).toBe('last7'));
});

it('renders the empty-range state', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/analytics/usage', ({ response }) =>
      response(200).json(testEmptyAnalyticsReport()),
    ),
  );
  renderPage(<AnalyticsUsagePage />, { route: '/analytics/usage' });
  expect(await screen.findByTestId('analytics-empty')).toBeInTheDocument();
});
