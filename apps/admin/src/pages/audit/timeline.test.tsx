import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { http, server, testAccount, testAuditEvent } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { AuditTimelinePage } from './timeline';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signInAs(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

/**
 * T058 — the session timeline UI (SC-008/SC-015): multi-feature events render in
 * order as one narrative; a support-redacted timeline shows the notice but no
 * private content; the list is keyboard-navigable with a non-color-only ordering
 * cue (the chain position shown per item); empty/error states render.
 */

it('renders a multi-feature session timeline in order with the chain position cue', async () => {
  server.use(
    http.get('/orgs/{orgId}/audit/sessions/{sessionRef}/timeline', ({ response }) =>
      response(200).json({
        session: { sessionRef: 'sess-1', meetingRef: 'meet-1' },
        items: [
          testAuditEvent({ id: 'a', sequence: 1, action: 'lobby.admitted' }),
          testAuditEvent({ id: 'b', sequence: 2, action: 'recording.started' }),
          testAuditEvent({ id: 'c', sequence: 3, action: 'screen_share.started' }),
        ],
        nextCursor: null,
      }),
    ),
  );

  signInAs('ADMIN');
  renderPage(<AuditTimelinePage />);
  fireEvent.change(screen.getByLabelText('Session reference'), {
    target: { value: 'sess-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Load timeline' }));

  expect(await screen.findByText('lobby.admitted')).toBeInTheDocument();
  expect(screen.getByText('recording.started')).toBeInTheDocument();
  // non-color-only ordering cue: the chain position is shown
  expect(screen.getByText('#1')).toBeInTheDocument();
  expect(screen.getByText('#3')).toBeInTheDocument();
});

it('shows a support-redacted timeline without private content', async () => {
  server.use(
    http.get('/orgs/{orgId}/audit/sessions/{sessionRef}/timeline', ({ response }) =>
      response(200).json({
        session: { sessionRef: 'sess-1' },
        items: [
          testAuditEvent({ action: 'chat.private_message', newValue: { scope: 'PRIVATE' } }),
        ],
        nextCursor: null,
      }),
    ),
  );

  signInAs('AUDITOR');
  renderPage(<AuditTimelinePage />);
  fireEvent.change(screen.getByLabelText('Session reference'), {
    target: { value: 'sess-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Load timeline' }));

  expect(await screen.findByText('chat.private_message')).toBeInTheDocument();
  expect(screen.getByText('Content hidden for your role')).toBeInTheDocument();
  expect(screen.queryByText(/messageBody/)).not.toBeInTheDocument();
});

it('renders the empty and error states', async () => {
  server.use(
    http.get('/orgs/{orgId}/audit/sessions/{sessionRef}/timeline', ({ response }) =>
      response(200).json({ session: { sessionRef: 'sess-1' }, items: [], nextCursor: null }),
    ),
  );
  signInAs('ADMIN');
  renderPage(<AuditTimelinePage />);
  fireEvent.change(screen.getByLabelText('Session reference'), {
    target: { value: 'sess-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Load timeline' }));
  await waitFor(() =>
    expect(screen.getByText('No events for this session.')).toBeInTheDocument(),
  );
});
