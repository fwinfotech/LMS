import type { components } from '@repo/conferencing-api-client';
import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import i18n from '../../i18n';
import { apiError, http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { MyAttendancePage } from './me';
import { CertificateVerifyPage } from './verify';

/**
 * T093 — the participant self-view spec (US1, SC-014/SC-016). RTL + typed MSW: the self-view
 * shows ONLY the caller's own record/certificate; a caller with no record sees the empty
 * state; en + hi. (Cross-participant isolation is enforced server-side — the endpoint returns
 * only the token-owner's record; the page renders exactly what the server returns.)
 */

const MEDIA_SESSION = 'd1e054a0-0000-4000-8000-000000000010';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

function selfRow(
  over: Partial<components['schemas']['AttendanceRecordItemDto']> = {},
): components['schemas']['AttendanceRecordItemDto'] {
  return {
    recordId: 'rec-me',
    meetingId: 'm1',
    mediaSessionId: MEDIA_SESSION,
    occurrenceId: null,
    subject: { type: 'GUEST', accountId: null, guestId: 'g1', displayName: 'Me' },
    creditedMinutes: 42,
    breakoutMinutes: 0,
    firstJoinAt: '2026-06-13T10:00:00.000Z',
    lastLeaveAt: '2026-06-13T10:42:00.000Z',
    lateJoin: false,
    earlyLeave: false,
    effectiveLengthMinutes: 50,
    effectiveLengthBasis: 'ACTUAL',
    derivedVerdict: 'PRESENT',
    effectiveVerdict: 'PRESENT',
    overridden: false,
    override: null,
    participationScore: 88,
    scoreInputs: null,
    certificate: { id: 'c1', status: 'ISSUED', issuedAt: '2026-06-13T11:00:00.000Z' },
    ...over,
  };
}

it("shows ONLY the caller's own record (credited time + verdict + certificate)", async () => {
  server.use(
    http.get('/sessions/{mediaSessionId}/attendance/me', ({ response }) =>
      response(200).json(selfRow()),
    ),
  );
  renderPage(<MyAttendancePage />, {
    route: `/sessions/${MEDIA_SESSION}/attendance/me?token=guest-token`,
    path: '/sessions/:mediaSessionId/attendance/me',
  });
  expect(await screen.findByTestId('attendance-self')).toBeInTheDocument();
  expect(screen.getByTestId('attendance-self-credited')).toHaveTextContent('42');
  expect(screen.getByTestId('attendance-self-verdict')).toHaveTextContent('Present');
  expect(screen.getByTestId('attendance-self-certificate')).toHaveTextContent('ISSUED');
});

it('SC-014: a caller with no record for the session sees the empty state (404)', async () => {
  server.use(
    http.get('/sessions/{mediaSessionId}/attendance/me', () => apiError(404, 'NOT_FOUND')),
  );
  renderPage(<MyAttendancePage />, {
    route: `/sessions/${MEDIA_SESSION}/attendance/me?token=guest-token`,
    path: '/sessions/:mediaSessionId/attendance/me',
  });
  expect(await screen.findByTestId('attendance-self-empty')).toBeInTheDocument();
});

it('renders the self-view in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  server.use(
    http.get('/sessions/{mediaSessionId}/attendance/me', ({ response }) =>
      response(200).json(selfRow()),
    ),
  );
  renderPage(<MyAttendancePage />, {
    route: `/sessions/${MEDIA_SESSION}/attendance/me?token=guest-token`,
    path: '/sessions/:mediaSessionId/attendance/me',
  });
  expect(await screen.findByRole('heading', { name: 'मेरी उपस्थिति' })).toBeInTheDocument();
  expect(await screen.findByTestId('attendance-self-verdict')).toHaveTextContent('उपस्थित');
});

// The public verify page (re-exercised here for the web suite's attendance coverage).
it('the public verify page needs no auth and renders a validity text label', async () => {
  server.use(
    http.get('/verify/certificates/{token}', ({ response }) =>
      response(200).json({ valid: false, status: 'NOT_VALID_UNKNOWN' } as never),
    ),
  );
  renderPage(<CertificateVerifyPage />, {
    route: '/verify/certificates/Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA',
    path: '/verify/certificates/:token',
  });
  expect(await screen.findByTestId('verify-status')).toHaveAttribute('data-valid', 'false');
});
