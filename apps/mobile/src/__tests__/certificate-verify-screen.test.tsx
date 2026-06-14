import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderScreenWithParams } from '../test/test-utils';

/**
 * Feature 013 — the PUBLIC certificate verify screen (US6). The api-client is
 * mocked at the boundary. Covers: a deep-linked token auto-verifies and shows the
 * VALID label as TEXT (non-color glyph); a revoked token shows the revoked label;
 * an unknown token shows the not-valid label; pasting a token + pressing verify
 * triggers the lookup.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

import { CertificateVerifyScreen } from '../screens/records/certificate-verify-screen';

afterEach(() => {
  mockGet.mockReset();
});

it('auto-verifies a deep-linked token and shows the valid label', async () => {
  mockGet.mockResolvedValue(
    ok({
      valid: true,
      status: 'VALID',
      subjectDisplayName: 'Asha Rao',
      session: { meetingTitle: 'Intake', sessionDate: '2026-06-01' },
      criteriaMet: {},
      issuedAt: '2026-06-01T11:00:00.000Z',
      revokedAt: null,
    }),
  );

  renderScreenWithParams(CertificateVerifyScreen, { token: 'cert-1' });

  expect(await screen.findByText('Valid certificate')).toBeTruthy();
  expect(screen.getByText('Asha Rao')).toBeTruthy();
});

it('shows the revoked label for a revoked certificate', async () => {
  mockGet.mockResolvedValue(
    ok({
      valid: false,
      status: 'NOT_VALID_REVOKED',
      subjectDisplayName: 'Asha Rao',
      session: null,
      criteriaMet: null,
      issuedAt: null,
      revokedAt: '2026-06-05T00:00:00.000Z',
    }),
  );

  renderScreenWithParams(CertificateVerifyScreen, { token: 'cert-1' });

  expect(
    await screen.findByText('This certificate has been revoked.'),
  ).toBeTruthy();
});

it('verifies a pasted token on press', async () => {
  mockGet.mockResolvedValue(
    ok({
      valid: false,
      status: 'NOT_VALID_UNKNOWN',
      subjectDisplayName: null,
      session: null,
      criteriaMet: null,
      issuedAt: null,
      revokedAt: null,
    }),
  );

  renderScreenWithParams(CertificateVerifyScreen, {});

  fireEvent.changeText(
    screen.getByLabelText('Certificate token'),
    'pasted-token',
  );
  fireEvent.press(screen.getByRole('button', { name: 'Verify' }));

  await waitFor(() => expect(mockGet).toHaveBeenCalled());
  expect(
    await screen.findByText('No certificate matches this code.'),
  ).toBeTruthy();
});
