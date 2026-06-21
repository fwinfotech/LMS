import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount, testAnalyticsReport } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AnalyticsVerticalPage } from './vertical';

/**
 * T067 — US5 vertical dashboard. The vertical-appropriate set/labels render; switching the
 * vertical selector requests the new set (the data changes per the server, not the page).
 */
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

it('renders the active vertical set and switches set on the selector', async () => {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'ADMIN' },
  });
  let lastVertical = '';
  server.use(
    http.get('/orgs/{orgId}/analytics/vertical', ({ request, response }) => {
      lastVertical = new URL(request.url).searchParams.get('vertical') ?? '';
      return response(200).json(
        testAnalyticsReport({
          vertical: 'EDUCATION',
          series: [
            {
              metricKey: 'education.certificateIssuance',
              dimension: '_all',
              points: [{ date: '2026-06-13', value: 1 }],
            },
          ],
          totals: [{ metricKey: 'education.certificateIssuance', value: 1 }],
        }),
      );
    }),
  );
  renderPage(<AnalyticsVerticalPage />, { route: '/analytics/vertical' });
  expect(await screen.findByTestId('total-education.certificateIssuance')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Vertical'), { target: { value: 'THERAPY' } });
  await waitFor(() => expect(lastVertical).toBe('THERAPY'));
});
