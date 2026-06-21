import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import {
  http,
  server,
  testAccount,
  testDiagnosticsTimeline,
  testOperationalHealth,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { DiagnosticsPage } from './index';

/**
 * T055 — the read-only support diagnostics surface (US3). RTL + typed MSW: renders health +
 * a SUPPORT-redacted timeline; asserts NO message body / file / media field is shown; status
 * is conveyed by text (not color alone). Read-only — no write controls.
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
  return http.get('/orgs/{orgId}/admin/diagnostics/health', ({ response }) =>
    response(200).json(testOperationalHealth()),
  );
}

it('renders operational health with status as text (not color-only)', async () => {
  signIn('OWNER');
  server.use(healthHandler());
  renderPage(<DiagnosticsPage />, { route: '/diagnostics' });

  expect(await screen.findByTestId('diagnostics-health-table')).toBeInTheDocument();
  expect(screen.getByTestId('diagnostics-component-database')).toHaveTextContent('Up');
  expect(screen.getByTestId('diagnostics-component-scheduler')).toHaveTextContent('Degraded');
});

it('renders the redacted timeline with no body/file/media field', async () => {
  signIn('AUDITOR');
  server.use(
    healthHandler(),
    http.get('/orgs/{orgId}/admin/diagnostics/sessions/{sessionRef}/timeline', ({ response }) =>
      response(200).json(testDiagnosticsTimeline()),
    ),
  );
  renderPage(<DiagnosticsPage />, { route: '/diagnostics' });
  await screen.findByTestId('diagnostics-health-table');

  fireEvent.change(screen.getByTestId('diagnostics-session-input'), {
    target: { value: 'sess-1' },
  });
  fireEvent.click(screen.getByTestId('diagnostics-timeline-load'));

  expect(await screen.findByTestId('diagnostics-timeline-table')).toBeInTheDocument();
  // Sequence + action metadata visible; the chat row's body is absent.
  expect(screen.getByText('chat.message_sent')).toBeInTheDocument();
  expect(screen.queryByText(/mediaUrl|fileContent|transcript/i)).not.toBeInTheDocument();
});

it('has no write controls (read-only)', async () => {
  signIn('OWNER');
  server.use(healthHandler());
  renderPage(<DiagnosticsPage />, { route: '/diagnostics' });
  await screen.findByTestId('diagnostics-health-table');

  // The only button is the (read-only) timeline loader; there is no save/delete/place control.
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]).toHaveTextContent('Load timeline');
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(healthHandler());
  renderPage(<DiagnosticsPage />, { route: '/diagnostics' });
  expect(await screen.findByRole('heading', { name: 'सहायता निदान' })).toBeInTheDocument();
});
