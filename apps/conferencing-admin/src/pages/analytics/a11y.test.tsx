import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount, testAnalyticsReport } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AnalyticsUsagePage } from './usage';

/**
 * T070 — accessibility (WCAG 2.2 AA / SC-012). Every chart has an equivalent data table; the
 * chart is aria-hidden decoration (the table carries the semantics); the range filter is a
 * labeled, keyboard-navigable native control.
 */
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

it('every chart has an equivalent data table; the chart svg is aria-hidden', async () => {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'ADMIN' },
  });
  server.use(
    http.get('/orgs/{orgId}/analytics/usage', ({ response }) =>
      response(200).json(testAnalyticsReport()),
    ),
  );
  const { container } = renderPage(<AnalyticsUsagePage />, { route: '/analytics/usage' });

  const figure = await screen.findByTestId('chart-meeting.held-_all');
  // a data table accompanies the chart figure.
  expect(figure.querySelector('table')).not.toBeNull();
  // the chart decoration is aria-hidden (the table is the source of truth).
  expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
});

it('the range filter is a labeled, keyboard-navigable native control', async () => {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role: 'ADMIN' },
  });
  server.use(
    http.get('/orgs/{orgId}/analytics/usage', ({ response }) =>
      response(200).json(testAnalyticsReport()),
    ),
  );
  renderPage(<AnalyticsUsagePage />, { route: '/analytics/usage' });
  const select = await screen.findByLabelText('Date range');
  expect(select.tagName).toBe('SELECT');
});
