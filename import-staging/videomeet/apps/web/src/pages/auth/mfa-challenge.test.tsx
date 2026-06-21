import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, getSession } from '../../hooks/use-auth';
import { MfaChallengePage } from './mfa-challenge';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ROUTE = {
  route: { pathname: '/auth/mfa-challenge', state: { mfaToken: 'mfa-jwt-1' } },
};

function successResponse() {
  return {
    status: 'ok' as const,
    accessToken: 'access-jwt-1',
    accessTokenExpiresIn: 900,
    refreshToken: 'refresh-1',
    account: testAccount({ mfaEnabled: true }),
    membership: null,
  };
}

it('completes sign-in with a TOTP code (US4-AS3)', async () => {
  let sentBody: unknown = null;
  server.use(
    http.post('/auth/mfa/challenge', async ({ request, response }) => {
      sentBody = await request.json();
      return response(200).json(successResponse());
    }),
  );

  renderPage(<MfaChallengePage />, ROUTE);
  fireEvent.change(screen.getByLabelText('Authenticator code'), {
    target: { value: '123456' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));

  await waitFor(() => expect(getSession()?.accessToken).toBe('access-jwt-1'));
  expect(sentBody).toEqual({ mfaToken: 'mfa-jwt-1', code: '123456' });
});

it('completes sign-in with a recovery code (US4-AS4)', async () => {
  let sentBody: unknown = null;
  server.use(
    http.post('/auth/mfa/challenge', async ({ request, response }) => {
      sentBody = await request.json();
      return response(200).json(successResponse());
    }),
  );

  renderPage(<MfaChallengePage />, ROUTE);
  fireEvent.click(
    screen.getByRole('button', { name: 'Use a recovery code instead' }),
  );
  fireEvent.change(screen.getByLabelText('Recovery code'), {
    target: { value: 'ABCDE-FGHJK' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));

  await waitFor(() => expect(getSession()?.accessToken).toBe('access-jwt-1'));
  expect(sentBody).toEqual({
    mfaToken: 'mfa-jwt-1',
    recoveryCode: 'ABCDE-FGHJK',
  });
});

it('renders the typed invalid-code state', async () => {
  server.use(
    http.post('/auth/mfa/challenge', ({ response }) =>
      response.untyped(apiError(401, 'INVALID_MFA_CODE')),
    ),
  );

  renderPage(<MfaChallengePage />, ROUTE);
  fireEvent.change(screen.getByLabelText('Authenticator code'), {
    target: { value: '000000' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'That code is not valid.',
  );
  expect(getSession()).toBeNull();
});

it('explains when the challenge token is missing', () => {
  renderPage(<MfaChallengePage />, { route: '/auth/mfa-challenge' });

  expect(screen.getByRole('alert')).toHaveTextContent(
    'Start again from the sign-in page.',
  );
});
