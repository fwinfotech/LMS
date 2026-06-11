import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
  http,
  server,
  testAccount,
  testMeetingSummary,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { AdminMeetingsPage } from './index';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signIn(role: OrgRole = 'ADMIN') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

it('renders the org-wide meeting list with viewer-local times (US8, R14)', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/meetings', ({ response }) =>
      response(200).json({
        items: [
          testMeetingSummary({ title: 'Client A intake' }),
          testMeetingSummary({
            id: 'd1e054a0-0000-4000-8000-000000000011',
            title: 'Client B follow-up',
            status: 'ENDED',
            nextOccurrenceStartsAt: null,
          }),
        ],
        nextCursor: null,
      }),
    ),
  );

  renderPage(<AdminMeetingsPage />);

  expect(await screen.findByText('Client A intake')).toBeInTheDocument();
  expect(screen.getByText('Client B follow-up')).toBeInTheDocument();
  // Ended meeting with no next session shows the placeholder.
  expect(screen.getByText('No upcoming session')).toBeInTheDocument();
  // Upcoming row renders a zone-qualified local time (assert a date present).
  const row = screen.getByText('Client A intake').closest('tr');
  expect(row?.textContent).toMatch(/2026/);
});

it('filters by status (sends the status query param)', async () => {
  signIn();
  let seenStatus: string | null = null;
  server.use(
    http.get('/orgs/{orgId}/meetings', ({ request, response }) => {
      seenStatus = new URL(request.url).searchParams.get('status');
      return response(200).json({ items: [], nextCursor: null });
    }),
  );

  renderPage(<AdminMeetingsPage />);

  fireEvent.change(await screen.findByLabelText('Status'), {
    target: { value: 'CANCELLED' },
  });

  expect(await screen.findByText('No meetings match the filters.')).toBeInTheDocument();
  expect(seenStatus).toBe('CANCELLED');
});

it('renders a typed not-permitted state on 403 (Participant)', async () => {
  signIn('PARTICIPANT');
  server.use(
    http.get('/orgs/{orgId}/meetings', ({ response }) =>
      response.untyped(apiError(403, 'PERMISSION_DENIED')),
    ),
  );

  renderPage(<AdminMeetingsPage />);

  expect(
    await screen.findByText('You are not permitted to do this.'),
  ).toBeInTheDocument();
});
