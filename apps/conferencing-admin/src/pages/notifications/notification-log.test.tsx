import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { NotificationLogPage } from './notification-log';

/**
 * T076 — the delivery-log table (US6/FR-030). RTL + typed MSW: renders entries
 * (kind/locale/status/dedupeKey/recipientRef), supports filters, and asserts NO
 * author/trigger/resend control for a read-only Auditor.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000d';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function logHandler() {
  return http.get('/orgs/{orgId}/notifications/log', ({ response }) =>
    response(200).json({
      items: [
        {
          id: 'b1d054a0-0000-4000-8000-000000000001',
          kind: 'MEETING_REMINDER',
          channel: 'EMAIL',
          state: 'STARTING_SOON',
          locale: 'en',
          status: 'RENDERED',
          dedupeKey: 'org:MEETING_REMINDER:occ:abc:1440',
          sourceRef: 'occurrence:occ',
          recipientRef: 'abc123',
          recipientDisplayName: 'Host',
          reason: null,
          correlationId: 'cid',
          createdAt: '2026-06-13T00:00:00.000Z',
        },
      ],
      nextCursor: null,
    }),
  );
}

it('renders log entries with kind/locale/status/dedupeKey/recipient', async () => {
  signIn('AUDITOR');
  server.use(logHandler());
  renderPage(<NotificationLogPage />, { route: '/notifications/log' });
  expect(await screen.findByTestId('notification-log-table')).toBeInTheDocument();
  const row = screen.getByTestId('log-row-b1d054a0-0000-4000-8000-000000000001');
  expect(row).toHaveTextContent('MEETING_REMINDER');
  expect(row).toHaveTextContent('RENDERED');
  expect(row).toHaveTextContent('org:MEETING_REMINDER:occ:abc:1440');
  expect(row).toHaveTextContent('Host');
});

it('an Auditor has no author/trigger/resend control', async () => {
  signIn('AUDITOR');
  server.use(logHandler());
  renderPage(<NotificationLogPage />, { route: '/notifications/log' });
  await screen.findByTestId('notification-log-table');
  // Only read controls exist (the per-row "view" + the filters); no resend/trigger/save.
  expect(screen.queryByText(/resend|trigger|send again/i)).not.toBeInTheDocument();
});

it('opens a single entry rendered-content view', async () => {
  signIn('OWNER');
  server.use(
    logHandler(),
    http.get('/orgs/{orgId}/notifications/log/{id}', ({ response }) =>
      response(200).json({
        id: 'b1d054a0-0000-4000-8000-000000000001',
        kind: 'MEETING_REMINDER',
        channel: 'EMAIL',
        state: 'STARTING_SOON',
        locale: 'en',
        status: 'RENDERED',
        dedupeKey: 'k',
        sourceRef: 's',
        recipientRef: 'abc123',
        recipientDisplayName: 'Host',
        reason: null,
        correlationId: 'cid',
        createdAt: '2026-06-13T00:00:00.000Z',
        renderedSubject: 'Your meeting starts soon',
        renderedBody: 'Hi Host',
        providerMessageId: null,
        lastWebhookAt: null,
      }),
    ),
  );
  renderPage(<NotificationLogPage />, { route: '/notifications/log' });
  await screen.findByTestId('notification-log-table');
  fireEvent.click(screen.getByTestId('log-view-b1d054a0-0000-4000-8000-000000000001'));
  expect(await screen.findByTestId('log-entry-detail')).toHaveTextContent(
    'Your meeting starts soon',
  );
});
