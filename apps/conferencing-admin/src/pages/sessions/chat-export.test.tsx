import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import type { ChatExportDto } from '../../hooks/use-chat-export';
import { apiError, http, server, testAccount, testSessionRoster } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AdminSessionsPage } from './index';

/**
 * T062 — the compliance chat-export affordance spec (US8, SC-011). RTL + typed MSW:
 * the session view shows an export affordance gated to chat:export (hidden for a
 * member lacking it); activating it calls GET /orgs/:orgId/session/:meetingId/chat/
 * export and renders the artifact (author/timestamp/scope/recipient-scope; tombstoned
 * shown as deleted). No live socket; keyboard-operable; i18n'd.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';
const ROUTE = `/meetings/${MEETING_ID}/session`;
const PATH = '/meetings/:meetingId/session';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function rosterHandler() {
  return http.get('/orgs/{orgId}/session/{meetingId}/roster', ({ response }) =>
    response(200).json(testSessionRoster()),
  );
}

function exportBody(): ChatExportDto {
  return {
    meetingId: MEETING_ID,
    exportedByActor: 'acct:1',
    exportedAt: '2026-06-12T11:00:00.000Z',
    correlationId: 'c1',
    messageCount: 2,
    messages: [
      {
        id: 'r1',
        scope: 'ROOM',
        author: { resolvedIdentityKey: 'acct:1', displayName: 'Practitioner', role: 'HOST' },
        recipients: null,
        createdAt: '2026-06-12T10:00:00.000Z',
        state: 'ACTIVE',
        body: 'room hello',
        fileRef: null,
        deletion: null,
      },
      {
        id: 'p1',
        scope: 'PRIVATE',
        author: { resolvedIdentityKey: 'acct:1', displayName: 'Practitioner', role: 'HOST' },
        recipients: [{ resolvedIdentityKey: 'guest:2', role: 'PARTICIPANT' }],
        createdAt: '2026-06-12T10:01:00.000Z',
        state: 'TOMBSTONED',
        body: null,
        fileRef: null,
        deletion: {
          reason: 'MODERATION',
          deletedByActor: 'acct:1',
          deletedAt: '2026-06-12T10:02:00.000Z',
        },
      },
    ],
  };
}

it('shows the export affordance for a compliance role (AUDITOR) and renders the artifact', async () => {
  signIn('AUDITOR');
  server.use(
    rosterHandler(),
    http.get('/orgs/{orgId}/session/{meetingId}/chat/export', ({ response }) =>
      response(200).json(exportBody()),
    ),
  );
  renderPage(<AdminSessionsPage />, { route: ROUTE, path: PATH });

  const button = await screen.findByRole('button', { name: /export chat/i });
  fireEvent.click(button);

  // The artifact lists each message with author/scope; the private is shown deleted.
  await waitFor(() => expect(screen.getByText('room hello')).toBeInTheDocument());
  expect(screen.getByText(/2 messages/i)).toBeInTheDocument();
  expect(screen.getByText(/message deleted/i)).toBeInTheDocument();
  // Both messages are attributed to the practitioner.
  expect(screen.getAllByText('Practitioner').length).toBeGreaterThanOrEqual(2);
});

it('hides the export affordance for a member lacking chat:export (PARTICIPANT)', async () => {
  signIn('PARTICIPANT');
  server.use(rosterHandler());
  renderPage(<AdminSessionsPage />, { route: ROUTE, path: PATH });
  // The roster renders, but no export affordance is shown (default-deny in the UI).
  await screen.findByText(/Live session/i);
  expect(screen.queryByRole('button', { name: /export chat/i })).toBeNull();
});

it('a 403 PERMISSION_DENIED on export surfaces a "not permitted" notice', async () => {
  signIn('AUDITOR');
  server.use(
    rosterHandler(),
    http.get('/orgs/{orgId}/session/{meetingId}/chat/export', ({ response }) =>
      response.untyped(apiError(403, 'PERMISSION_DENIED')),
    ),
  );
  renderPage(<AdminSessionsPage />, { route: ROUTE, path: PATH });
  fireEvent.click(await screen.findByRole('button', { name: /export chat/i }));
  expect(await screen.findByText(/not permitted to export/i)).toBeInTheDocument();
});
