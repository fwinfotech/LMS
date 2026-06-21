import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { http, server, testAccount, testOrgDefaults } from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { MeetingDefaultsPage } from './meeting-defaults';

/**
 * T052 — the org meeting-defaults editor (US1). RTL + typed MSW: renders the baseline,
 * switches the vertical recommendation, submits a PUT, surfaces the less-safe note, and
 * disables editing for a role lacking org:settings:update.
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

function getHandler(over = {}) {
  return http.get('/orgs/{orgId}/admin/meeting-defaults', ({ response }) =>
    response(200).json(testOrgDefaults(over)),
  );
}

it('renders the baseline with the DEFAULT source note', async () => {
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<MeetingDefaultsPage />, { route: '/settings/meeting-defaults' });

  expect(await screen.findByTestId('defaults-source')).toHaveTextContent(
    'safe platform baseline',
  );
});

it('switches the vertical recommendation panel (vertical-aware presentation)', async () => {
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<MeetingDefaultsPage />, { route: '/settings/meeting-defaults' });
  await screen.findByTestId('defaults-source');

  const rec = screen.getByTestId('vertical-recommendation');
  expect(rec).toHaveTextContent('Tele-therapy');
  fireEvent.change(screen.getByTestId('vertical-select'), { target: { value: 'generic' } });
  expect(screen.getByTestId('vertical-recommendation')).toHaveTextContent('Recommended');
});

it('submits a PUT and shows the audited-save confirmation', async () => {
  signIn('OWNER');
  let sawPut = false;
  server.use(
    getHandler(),
    http.put('/orgs/{orgId}/admin/meeting-defaults', ({ response }) => {
      sawPut = true;
      return response(200).json(testOrgDefaults({ source: 'ORG' }));
    }),
  );
  renderPage(<MeetingDefaultsPage />, { route: '/settings/meeting-defaults' });
  await screen.findByTestId('defaults-source');

  fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
  await waitFor(() => expect(sawPut).toBe(true));
  expect(await screen.findByRole('status')).toHaveTextContent('recorded in the audit log');
});

it('surfaces the less-safe note when an unsafe option is chosen', async () => {
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<MeetingDefaultsPage />, { route: '/settings/meeting-defaults' });
  await screen.findByTestId('defaults-source');

  fireEvent.change(screen.getByLabelText('Admission policy'), { target: { value: 'OPEN' } });
  expect(await screen.findByTestId('less-safe-note')).toBeInTheDocument();
});

it('disables editing for an Auditor (no org:settings:update)', async () => {
  signIn('AUDITOR');
  server.use(getHandler({ source: 'ORG' }));
  renderPage(<MeetingDefaultsPage />, { route: '/settings/meeting-defaults' });

  expect(await screen.findByText(/Read-only/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save defaults' })).not.toBeInTheDocument();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<MeetingDefaultsPage />, { route: '/settings/meeting-defaults' });
  expect(
    await screen.findByRole('heading', { name: 'मीटिंग डिफ़ॉल्ट' }),
  ).toBeInTheDocument();
});
