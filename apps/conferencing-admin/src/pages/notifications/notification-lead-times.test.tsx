import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { NotificationLeadTimesPage } from './notification-lead-times';

/**
 * T077 — the reminder lead-time editor (US3/FR-029). RTL + typed MSW: renders + saves a
 * valid set; surfaces INVALID_LEAD_TIME.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000e';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function getHandler() {
  return http.get('/orgs/{orgId}/notifications/lead-times', ({ response }) =>
    response(200).json({
      offsetsMinutes: [1440, 10],
      source: 'DEFAULT',
      verticalDefaultMinutes: [1440, 10],
      minMinutes: 1,
      maxMinutes: 43200,
      maxCount: 8,
    }),
  );
}

it('renders the current lead-time set + vertical hint', async () => {
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<NotificationLeadTimesPage />, { route: '/notifications/lead-times' });
  const input = (await screen.findByTestId('lead-times-input')) as HTMLInputElement;
  expect(input.value).toBe('1440, 10');
});

it('saves a valid set via the contract', async () => {
  signIn('ADMIN');
  let saved = false;
  server.use(
    getHandler(),
    http.put('/orgs/{orgId}/notifications/lead-times', ({ response }) => {
      saved = true;
      return response(200).json({
        offsetsMinutes: [1440, 60, 10],
        source: 'ORG',
        verticalDefaultMinutes: [1440, 10],
        minMinutes: 1,
        maxMinutes: 43200,
        maxCount: 8,
      });
    }),
  );
  renderPage(<NotificationLeadTimesPage />, { route: '/notifications/lead-times' });
  await screen.findByTestId('lead-times-input');
  fireEvent.change(screen.getByTestId('lead-times-input'), {
    target: { value: '1440, 60, 10' },
  });
  fireEvent.click(screen.getByTestId('lead-times-save'));
  await waitFor(() => expect(saved).toBe(true));
});

it('surfaces INVALID_LEAD_TIME', async () => {
  signIn('ADMIN');
  server.use(
    getHandler(),
    http.put('/orgs/{orgId}/notifications/lead-times', () => apiError(422, 'INVALID_LEAD_TIME')),
  );
  renderPage(<NotificationLeadTimesPage />, { route: '/notifications/lead-times' });
  await screen.findByTestId('lead-times-input');
  fireEvent.click(screen.getByTestId('lead-times-save'));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});
