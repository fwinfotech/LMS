import type { OrgRole } from '@repo/conferencing-domain';
import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import { http, server, testAccount, testAuditEvent } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AuditPage } from './index';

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
 * T056 — the UI half of the separation-of-duties guarantee (SC-009). With a
 * SERVER-redacted payload (metadata present, content fields absent) the list
 * renders the metadata + the "content hidden" notice and NEVER a body/media field
 * (the client cannot reveal what the server did not send). With a full payload the
 * richer view renders.
 */

it('renders a support-redacted event with the content-hidden notice (no body/media)', async () => {
  const redacted = testAuditEvent({
    action: 'chat.private_message',
    newValue: { scope: 'PRIVATE' }, // content keys stripped by the server
  });
  server.use(
    http.get('/orgs/{orgId}/audit/events', ({ response }) =>
      response(200).json({ items: [redacted], nextCursor: null }),
    ),
  );

  signInAs('AUDITOR');
  renderPage(<AuditPage />);

  expect(await screen.findByText('chat.private_message')).toBeInTheDocument();
  // the redaction notice is shown
  expect(screen.getByText('Content hidden for your role')).toBeInTheDocument();
  // no message body / media field is anywhere in the DOM
  expect(screen.queryByText(/messageBody/)).not.toBeInTheDocument();
  expect(screen.queryByText(/recordingMedia/)).not.toBeInTheDocument();
});

it('renders a full (admin/auditor) payload without the redaction notice', async () => {
  const full = testAuditEvent({
    action: 'chat.private_message',
    newValue: { scope: 'PRIVATE', messageBody: 'visible to compliance' },
  });
  server.use(
    http.get('/orgs/{orgId}/audit/events', ({ response }) =>
      response(200).json({ items: [full], nextCursor: null }),
    ),
  );

  signInAs('ADMIN');
  renderPage(<AuditPage />);

  expect(await screen.findByText('chat.private_message')).toBeInTheDocument();
  expect(screen.getByText(/visible to compliance/)).toBeInTheDocument();
  expect(screen.queryByText('Content hidden for your role')).not.toBeInTheDocument();
});
