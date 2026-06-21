import type { components } from '@repo/conferencing-api-client';
import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AttendanceCertificatesPage } from './certificates';

/**
 * T085 — the admin certificate console spec (US5/US6, SC-008/SC-010/SC-016). RTL + typed MSW:
 * the list shows certificates with explicit TEXT statuses; revoke flips the status to REVOKED;
 * the issue/revoke controls are disabled for a role lacking attendance:manage; en + hi.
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

function cert(
  over: Partial<components['schemas']['CertificateDto']> = {},
): components['schemas']['CertificateDto'] {
  return {
    certificateId: 'cert-1',
    mediaSessionId: 's1',
    meetingId: 'm1',
    subject: { type: 'ACCOUNT', accountId: 'a1', guestId: null, displayName: 'Asha' },
    criteriaMet: {},
    issuedAt: '2026-06-13T11:00:00.000Z',
    status: 'ISSUED',
    revokedAt: null,
    revokedByAccountId: null,
    revokeReason: null,
    verifyUrl: null,
    qrSvg: null,
    ...over,
  };
}

function listHandler(items: components['schemas']['CertificateDto'][]) {
  return http.get('/orgs/{orgId}/certificates', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

it('lists certificates with explicit TEXT statuses', async () => {
  signIn('OWNER');
  server.use(listHandler([cert()]));
  renderPage(<AttendanceCertificatesPage />, {
    route: '/attendance/certificates',
    path: '/attendance/certificates',
  });
  expect(await screen.findByTestId('attendance-certificates-table')).toBeInTheDocument();
  expect(screen.getByTestId('certificate-status-cert-1')).toHaveTextContent('Issued');
});

it('SC-010: revoke flips the status to REVOKED', async () => {
  signIn('OWNER');
  let revoked = false;
  server.use(
    http.get('/orgs/{orgId}/certificates', ({ response }) =>
      response(200).json({
        items: [revoked ? cert({ status: 'REVOKED' }) : cert()],
        nextCursor: null,
      }),
    ),
    http.post('/orgs/{orgId}/certificates/{certificateId}/revoke', ({ response }) => {
      revoked = true;
      return response(200).json(cert({ status: 'REVOKED' }));
    }),
  );
  renderPage(<AttendanceCertificatesPage />, {
    route: '/attendance/certificates',
    path: '/attendance/certificates',
  });
  fireEvent.click(await screen.findByTestId('certificate-revoke-cert-1'));
  await waitFor(() =>
    expect(screen.getByTestId('certificate-status-cert-1')).toHaveTextContent('Revoked'),
  );
});

it('SC-016: issue + revoke controls are disabled for an Auditor (no attendance:manage)', async () => {
  signIn('AUDITOR');
  server.use(listHandler([cert()]));
  renderPage(<AttendanceCertificatesPage />, {
    route: '/attendance/certificates',
    path: '/attendance/certificates',
  });
  expect(await screen.findByTestId('attendance-issue-submit')).toBeDisabled();
  expect(await screen.findByTestId('certificate-revoke-cert-1')).toBeDisabled();
});

it('renders the certificate console in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(listHandler([cert()]));
  renderPage(<AttendanceCertificatesPage />, {
    route: '/attendance/certificates',
    path: '/attendance/certificates',
  });
  expect(await screen.findByRole('heading', { name: 'प्रमाणपत्र' })).toBeInTheDocument();
  expect(await screen.findByTestId('certificate-status-cert-1')).toHaveTextContent('जारी');
});
