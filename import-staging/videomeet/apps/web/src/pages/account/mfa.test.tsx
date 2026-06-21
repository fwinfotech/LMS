import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, getSession, setSession } from '../../hooks/use-auth';
import { MfaPage } from './mfa';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

function signIn(mfaEnabled: boolean) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled }),
    membership: null,
  });
}

const RECOVERY_CODES = [
  'AAAAA-BBBBB',
  'CCCCC-DDDDD',
  'EEEEE-FFFFF',
  'GGGGG-HHHHH',
  'JJJJJ-KKKKK',
  'LLLLL-MMMMM',
  'NNNNN-PPPPP',
  'QQQQQ-RRRRR',
  'SSSSS-TTTTT',
  'UUUUU-VVVVV',
];

it('enrolls: secret shown once, confirm yields exactly 10 recovery codes (US4-AS2)', async () => {
  server.use(
    http.post('/me/mfa/enrollment', ({ response }) =>
      response(200).json({
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUri: 'otpauth://totp/VideoMeet:user@example.test?secret=JBSWY3DPEHPK3PXP',
      }),
    ),
    http.post('/me/mfa/enrollment/confirm', ({ response }) =>
      response(200).json({ recoveryCodes: RECOVERY_CODES }),
    ),
  );

  signIn(false);
  renderPage(<MfaPage />);

  expect(screen.getByRole('status')).toHaveTextContent(
    'Two-factor authentication is not enrolled.',
  );

  fireEvent.click(screen.getByRole('button', { name: 'Start enrollment' }));

  expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
  expect(
    screen.getByText(/This secret is shown exactly once/),
  ).toBeInTheDocument();

  fireEvent.change(
    screen.getByLabelText('Code from your authenticator app'),
    { target: { value: '123456' } },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Confirm enrollment' }));

  expect(
    await screen.findByText('Two-factor authentication is now enabled.'),
  ).toBeInTheDocument();
  for (const code of RECOVERY_CODES) {
    expect(screen.getByText(code)).toBeInTheDocument();
  }
  expect(
    screen.getByText(/Store these 10 single-use codes somewhere safe/),
  ).toBeInTheDocument();
  expect(getSession()?.account.mfaEnabled).toBe(true);
});

it('renders the typed invalid-code state on confirm', async () => {
  server.use(
    http.post('/me/mfa/enrollment', ({ response }) =>
      response(200).json({ secret: 'SECRET', otpauthUri: 'otpauth://x' }),
    ),
    http.post('/me/mfa/enrollment/confirm', ({ response }) =>
      response.untyped(apiError(401, 'INVALID_MFA_CODE')),
    ),
  );

  signIn(false);
  renderPage(<MfaPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start enrollment' }));
  fireEvent.change(
    await screen.findByLabelText('Code from your authenticator app'),
    { target: { value: '000000' } },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Confirm enrollment' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'That code is not valid.',
  );
});

it('regenerates recovery codes when enrolled (US4-AS5)', async () => {
  server.use(
    http.post('/me/mfa/recovery-codes/regenerate', ({ response }) =>
      response(200).json({ recoveryCodes: RECOVERY_CODES }),
    ),
  );

  signIn(true);
  renderPage(<MfaPage />);

  fireEvent.change(
    screen.getByLabelText('Authenticator code to confirm regeneration'),
    { target: { value: '123456' } },
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Regenerate recovery codes' }),
  );

  expect(
    await screen.findByText(/New recovery codes issued/),
  ).toBeInTheDocument();
  expect(screen.getByText('AAAAA-BBBBB')).toBeInTheDocument();
});

it('renders the typed MFA_REQUIRED_FOR_ROLE state on disable', async () => {
  server.use(
    http.delete('/me/mfa', ({ response }) =>
      response.untyped(apiError(409, 'MFA_REQUIRED_FOR_ROLE')),
    ),
  );

  signIn(true);
  renderPage(<MfaPage />);

  const disableSection = screen.getByRole('region', {
    name: 'Disable two-factor authentication',
  });
  fireEvent.change(
    screen.getByLabelText('Code from your authenticator app'),
    { target: { value: '123456' } },
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Disable two-factor authentication',
    }),
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'required for your role and cannot be disabled',
  );
  expect(disableSection).toBeInTheDocument();
});
