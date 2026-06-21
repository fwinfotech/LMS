import type { OrgRole } from '@repo/conferencing-domain';
import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import { apiError, http, server, testAccount, testSessionRoster } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AdminSessionsPage } from './index';

/**
 * T068 — staff observation surface spec (US4/US3). The read-only roster + quality
 * + active mode render for an owned meeting; a foreign / not-own meeting (404) is
 * handled with a not-found notice. Via typed MSW, no live media/socket.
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

function signIn(role: OrgRole = 'HOST') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

it('renders the live roster with per-participant quality and the active mode (FR-013)', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/session/{meetingId}/roster', ({ response }) =>
      response(200).json(testSessionRoster()),
    ),
  );
  renderPage(<AdminSessionsPage />, { route: ROUTE, path: PATH });

  expect(await screen.findByText('Asha Client')).toBeInTheDocument();
  // Per-participant quality with a non-color textual cue.
  expect(screen.getByText(/Connection: Good/)).toBeInTheDocument();
  // The active mode is shown.
  expect(screen.getByText(/Room mode: Consultation/)).toBeInTheDocument();
});

it('a foreign / not-own meeting (404) renders a not-found notice (tenant isolation)', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/session/{meetingId}/roster', ({ response }) =>
      response.untyped(apiError(404, 'NOT_FOUND')),
    ),
  );
  renderPage(<AdminSessionsPage />, { route: ROUTE, path: PATH });

  expect(await screen.findByText(/not available for your account/i)).toBeInTheDocument();
});
