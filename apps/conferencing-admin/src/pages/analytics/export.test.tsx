import { fireEvent, screen } from '@testing-library/react';
import { HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount, testAnalyticsReport } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AnalyticsUsagePage } from './usage';

/**
 * T068 — US4 export flow (UI). The export button triggers the mutation with the selected
 * reportKind/format/range and shows the ready status on success.
 */
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

it('the export button fires the export mutation with USAGE + csv + the range', async () => {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'ADMIN' },
  });
  let exportedBody: Record<string, unknown> | null = null;
  server.use(
    http.get('/orgs/{orgId}/analytics/usage', ({ response }) =>
      response(200).json(testAnalyticsReport()),
    ),
    http.post('/orgs/{orgId}/analytics/export', async ({ request, response }) => {
      exportedBody = (await request.json()) as Record<string, unknown>;
      return response.untyped(
        HttpResponse.text('metric_key,dimension,date,value,cohort_size', {
          headers: { 'content-type': 'text/csv; charset=utf-8' },
        }),
      );
    }),
  );
  renderPage(<AnalyticsUsagePage />, { route: '/analytics/usage' });
  await screen.findByTestId('table-meeting.held-_all');

  fireEvent.click(screen.getByTestId('export-csv'));
  expect(await screen.findByRole('status')).toHaveTextContent('Export ready');
  expect(exportedBody).toMatchObject({ reportKind: 'USAGE', format: 'csv', preset: 'last30' });
});
