import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  http,
  server,
  apiError,
  testAccount,
  integrationHandlers,
  testCalendarConnection,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { CalendarPage } from './calendar';

/**
 * T059 — the admin calendar-connection page spec (F019/US3). RTL + typed MSW: the
 * mock/no-live note renders; connect / list / disconnect work; status is a TEXT label;
 * CALENDAR_ALREADY_CONNECTED / CALENDAR_NOT_CONNECTED surface as clear errors; en + hi
 * resolve.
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

const route = { route: '/integrations/calendar', path: '/integrations/calendar' };

it('renders the list with the mock/no-live note and status as a TEXT label', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<CalendarPage />, route);

  expect(await screen.findByTestId('calendar-table')).toBeInTheDocument();
  expect(screen.getByTestId('calendar-mock-note')).toHaveTextContent('no live OAuth');
  expect(
    screen.getByTestId('calendar-status-d3c054a0-0000-4000-8000-000000000501'),
  ).toHaveTextContent('Connected');
});

it('connects a calendar', async () => {
  signIn('OWNER');
  let connected = false;
  server.use(...integrationHandlers());
  // A second server.use() call takes precedence (MSW prepends each batch).
  server.use(
    http.post('/orgs/{orgId}/integrations/calendar/connect', ({ response }) => {
      connected = true;
      return response(201).json(testCalendarConnection({ provider: 'MICROSOFT' }));
    }),
  );
  renderPage(<CalendarPage />, route);
  await screen.findByTestId('calendar-table');

  fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'MICROSOFT' } });
  fireEvent.click(screen.getByTestId('calendar-connect-submit'));
  await waitFor(() => expect(connected).toBe(true));
});

it('disconnects a calendar (status reflects DISCONNECTED as text)', async () => {
  signIn('OWNER');
  let disconnected = false;
  server.use(...integrationHandlers());
  server.use(
    http.get('/orgs/{orgId}/integrations/calendar', ({ response }) =>
      response(200).json({
        items: [
          testCalendarConnection({ status: disconnected ? 'DISCONNECTED' : 'CONNECTED' }),
        ],
      }),
    ),
    http.post('/orgs/{orgId}/integrations/calendar/{id}/disconnect', ({ response }) => {
      disconnected = true;
      return response(200).json(testCalendarConnection({ status: 'DISCONNECTED' }));
    }),
  );
  renderPage(<CalendarPage />, route);
  await screen.findByTestId('calendar-table');

  fireEvent.click(
    screen.getByTestId('calendar-disconnect-d3c054a0-0000-4000-8000-000000000501'),
  );
  await waitFor(() =>
    expect(
      screen.getByTestId('calendar-status-d3c054a0-0000-4000-8000-000000000501'),
    ).toHaveTextContent('Disconnected'),
  );
});

it('surfaces CALENDAR_ALREADY_CONNECTED as a clear error', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  server.use(
    http.post('/orgs/{orgId}/integrations/calendar/connect', ({ response }) =>
      response.untyped(apiError(409, 'CALENDAR_ALREADY_CONNECTED')),
    ),
  );
  renderPage(<CalendarPage />, route);
  await screen.findByTestId('calendar-table');

  fireEvent.click(screen.getByTestId('calendar-connect-submit'));
  expect(await screen.findByText(/already connected/i)).toBeInTheDocument();
});

it('disables the connect/disconnect controls for an Auditor (read-only)', async () => {
  signIn('AUDITOR');
  server.use(...integrationHandlers());
  renderPage(<CalendarPage />, route);
  await screen.findByTestId('calendar-table');

  expect(screen.queryByTestId('calendar-connect-form')).not.toBeInTheDocument();
  expect(
    screen.getByTestId('calendar-disconnect-d3c054a0-0000-4000-8000-000000000501'),
  ).toBeDisabled();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<CalendarPage />, route);
  expect(
    await screen.findByRole('heading', { name: 'कैलेंडर कनेक्शन' }),
  ).toBeInTheDocument();
});
