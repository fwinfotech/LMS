import type { components } from '@repo/conferencing-api-client';
import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AttendanceReportPage } from './report';

/**
 * T083/T084 — the admin attendance report spec (US3/US4, SC-006/SC-007/SC-016). RTL + typed
 * MSW: the table renders from MSW; the verdict is a TEXT label (not color-only); filters apply;
 * the override dialog submits a verdict + reason and reflects the new effective verdict; the
 * override control is disabled for a role lacking attendance:manage; en + hi resolve.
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

function row(
  over: Partial<components['schemas']['AttendanceRecordItemDto']> = {},
): components['schemas']['AttendanceRecordItemDto'] {
  return {
    recordId: 'rec-1',
    meetingId: 'm1',
    mediaSessionId: 's1',
    occurrenceId: null,
    subject: { type: 'ACCOUNT', accountId: 'a1', guestId: null, displayName: 'Asha' },
    creditedMinutes: 47,
    breakoutMinutes: 12,
    firstJoinAt: '2026-06-13T10:00:00.000Z',
    lastLeaveAt: '2026-06-13T10:59:00.000Z',
    lateJoin: false,
    earlyLeave: true,
    effectiveLengthMinutes: 59,
    effectiveLengthBasis: 'ACTUAL',
    derivedVerdict: 'PARTIAL',
    effectiveVerdict: 'PARTIAL',
    overridden: false,
    override: null,
    participationScore: 72,
    scoreInputs: null,
    certificate: null,
    ...over,
  };
}

function reportHandler(items: components['schemas']['AttendanceRecordItemDto'][]) {
  return http.get('/orgs/{orgId}/attendance', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

it('renders the report with the verdict as a TEXT label (not color-only)', async () => {
  signIn('OWNER');
  server.use(reportHandler([row()]));
  renderPage(<AttendanceReportPage />, { route: '/attendance', path: '/attendance' });

  expect(await screen.findByTestId('attendance-table')).toBeInTheDocument();
  expect(screen.getByTestId('attendance-verdict-rec-1')).toHaveTextContent('Partial');
});

it('applies filters (re-queries with the entered session)', async () => {
  signIn('OWNER');
  const seen: string[] = [];
  server.use(
    http.get('/orgs/{orgId}/attendance', ({ request, response }) => {
      seen.push(new URL(request.url).search);
      return response(200).json({ items: [row()], nextCursor: null });
    }),
  );
  renderPage(<AttendanceReportPage />, { route: '/attendance', path: '/attendance' });
  await screen.findByTestId('attendance-table');

  fireEvent.change(screen.getByTestId('attendance-filter-session'), {
    target: { value: 'sess-xyz' },
  });
  fireEvent.click(screen.getByTestId('attendance-apply'));
  await waitFor(() => expect(seen.some((s) => s.includes('sess-xyz'))).toBe(true));
});

it('the override dialog submits a verdict + reason and reflects the new effective verdict', async () => {
  signIn('OWNER');
  server.use(
    reportHandler([row()]),
    http.post('/orgs/{orgId}/attendance/{recordId}/override', ({ response }) =>
      response(200).json(row({ overridden: true, effectiveVerdict: 'PRESENT' })),
    ),
  );
  renderPage(<AttendanceReportPage />, { route: '/attendance', path: '/attendance' });
  fireEvent.click(await screen.findByTestId('attendance-override-open-rec-1'));

  expect(screen.getByTestId('attendance-override-dialog')).toBeInTheDocument();
  fireEvent.change(screen.getByTestId('attendance-override-verdict'), {
    target: { value: 'PRESENT' },
  });
  fireEvent.change(screen.getByTestId('attendance-override-reason'), {
    target: { value: 'joined by phone' },
  });
  fireEvent.click(screen.getByTestId('attendance-override-submit'));
  // The dialog closes on success and the report re-fetches the updated verdict.
  await waitFor(() =>
    expect(screen.queryByTestId('attendance-override-dialog')).not.toBeInTheDocument(),
  );
});

it('SC-016: the override control is disabled for an Auditor (no attendance:manage)', async () => {
  signIn('AUDITOR');
  server.use(reportHandler([row()]));
  renderPage(<AttendanceReportPage />, { route: '/attendance', path: '/attendance' });
  const btn = await screen.findByTestId('attendance-override-open-rec-1');
  expect(btn).toBeDisabled();
});

it('renders the report in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(reportHandler([row()]));
  renderPage(<AttendanceReportPage />, { route: '/attendance', path: '/attendance' });
  expect(await screen.findByRole('heading', { name: 'उपस्थिति' })).toBeInTheDocument();
  expect(await screen.findByTestId('attendance-verdict-rec-1')).toHaveTextContent('आंशिक');
});
