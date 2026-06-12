import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { CertificateVerifyPage } from './verify';

/**
 * T092 — the public certificate verify page spec (US6, SC-009/SC-016). RTL + typed MSW: the
 * page renders valid + the non-sensitive details, renders not-valid for unknown and revoked
 * tokens, conveys validity by TEXT (not color-only), needs no auth; en + hi resolve.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const TOKEN = 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA';

function verifyHandler(body: Record<string, unknown>) {
  return http.get('/verify/certificates/{token}', ({ response }) =>
    response(200).json(body as never),
  );
}

it('SC-009: renders VALID + the non-sensitive details (text label, no auth)', async () => {
  server.use(
    verifyHandler({
      valid: true,
      status: 'VALID',
      subjectDisplayName: 'Asha',
      session: { meetingTitle: 'Yoga — June cohort', sessionDate: '2026-06-13' },
      criteriaMet: { creditedMinutes: 47 },
      issuedAt: '2026-06-13T10:30:00.000Z',
    }),
  );
  renderPage(<CertificateVerifyPage />, {
    route: `/verify/certificates/${TOKEN}`,
    path: '/verify/certificates/:token',
  });
  const status = await screen.findByTestId('verify-status');
  expect(status).toHaveAttribute('data-valid', 'true');
  expect(status).toHaveTextContent('Valid certificate');
  expect(screen.getByTestId('verify-subject')).toHaveTextContent('Asha');
  expect(screen.getByTestId('verify-session')).toHaveTextContent('Yoga — June cohort');
});

it('SC-009: renders NOT_VALID_UNKNOWN for a forged token (text, not color-only)', async () => {
  server.use(verifyHandler({ valid: false, status: 'NOT_VALID_UNKNOWN' }));
  renderPage(<CertificateVerifyPage />, {
    route: `/verify/certificates/${TOKEN}`,
    path: '/verify/certificates/:token',
  });
  const status = await screen.findByTestId('verify-status');
  expect(status).toHaveAttribute('data-valid', 'false');
  expect(status).toHaveTextContent('Not valid');
  expect(screen.queryByTestId('verify-subject')).not.toBeInTheDocument();
});

it('SC-010: renders NOT_VALID_REVOKED with the revoked date', async () => {
  server.use(
    verifyHandler({
      valid: false,
      status: 'NOT_VALID_REVOKED',
      subjectDisplayName: 'Asha',
      session: { meetingTitle: 'Yoga', sessionDate: '2026-06-13' },
      issuedAt: '2026-06-13T10:30:00.000Z',
      revokedAt: '2026-06-14T09:00:00.000Z',
    }),
  );
  renderPage(<CertificateVerifyPage />, {
    route: `/verify/certificates/${TOKEN}`,
    path: '/verify/certificates/:token',
  });
  const status = await screen.findByTestId('verify-status');
  expect(status).toHaveAttribute('data-valid', 'false');
  expect(status).toHaveTextContent('revoked');
  expect(screen.getByTestId('verify-revoked')).toHaveTextContent('2026-06-14');
});

it('renders the verify page in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  server.use(
    verifyHandler({
      valid: true,
      status: 'VALID',
      subjectDisplayName: 'Asha',
      session: { meetingTitle: 'योग', sessionDate: '2026-06-13' },
      criteriaMet: {},
      issuedAt: '2026-06-13T10:30:00.000Z',
    }),
  );
  renderPage(<CertificateVerifyPage />, {
    route: `/verify/certificates/${TOKEN}`,
    path: '/verify/certificates/:token',
  });
  expect(
    await screen.findByRole('heading', { name: 'प्रमाणपत्र सत्यापन' }),
  ).toBeInTheDocument();
  expect(await screen.findByTestId('verify-status')).toHaveTextContent('वैध प्रमाणपत्र');
});
