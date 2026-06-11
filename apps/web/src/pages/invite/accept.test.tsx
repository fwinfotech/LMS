import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { InviteAcceptPage } from './accept';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ROUTE = { route: '/invite/accept?token=tok-123' };

function previewHandler() {
  return http.get('/invitations/{token}', ({ response }) =>
    response(200).json({
      organizationName: 'Care Clinic',
      role: 'HOST',
      email: 'invitee@firm.test',
      status: 'PENDING',
      expiresAt: '2026-06-20T00:00:00.000Z',
    }),
  );
}

function signIn() {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ email: 'invitee@firm.test' }),
    membership: null,
  });
}

it('previews and accepts an invitation (US1-AS3)', async () => {
  signIn();
  server.use(
    previewHandler(),
    http.post('/invitations/{token}/accept', ({ response }) =>
      response(200).json({
        membership: {
          id: 'b6f054a0-0000-4000-8000-00000000000a',
          accountId: testAccount().id,
          displayName: 'Test User',
          email: 'invitee@firm.test',
          role: 'HOST',
          status: 'ACTIVE',
          mfaEnabled: false,
          createdAt: '2026-06-11T00:00:00.000Z',
          revokedAt: null,
        },
        organization: {
          id: 'c1d054a0-0000-4000-8000-00000000000b',
          name: 'Care Clinic',
        },
      }),
    ),
  );

  renderPage(<InviteAcceptPage />, ROUTE);

  expect(await screen.findByText('Care Clinic')).toBeInTheDocument();
  expect(screen.getByText('Practitioner')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

  expect(await screen.findByRole('status')).toHaveTextContent(
    'You joined Care Clinic as Practitioner.',
  );
});

it('renders the expired state from the preview 409 (US1-AS5)', async () => {
  server.use(
    http.get('/invitations/{token}', ({ response }) =>
      response.untyped(apiError(409, 'INVITATION_EXPIRED')),
    ),
  );

  renderPage(<InviteAcceptPage />, ROUTE);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This invitation has expired.',
  );
});

it('renders the typed email-mismatch 403 on accept', async () => {
  signIn();
  server.use(
    previewHandler(),
    http.post('/invitations/{token}/accept', ({ response }) =>
      response.untyped(apiError(403, 'INVITATION_EMAIL_MISMATCH')),
    ),
  );

  renderPage(<InviteAcceptPage />, ROUTE);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Accept invitation' }),
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'issued to a different email address',
  );
});

it('renders the typed already-in-organization 409 on accept (US1-AS6)', async () => {
  signIn();
  server.use(
    previewHandler(),
    http.post('/invitations/{token}/accept', ({ response }) =>
      response.untyped(apiError(409, 'ALREADY_IN_ORGANIZATION')),
    ),
  );

  renderPage(<InviteAcceptPage />, ROUTE);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Accept invitation' }),
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'already belongs to an organization',
  );
});

it('prompts to sign in before accepting when no session exists', async () => {
  server.use(previewHandler());

  renderPage(<InviteAcceptPage />, ROUTE);

  expect(await screen.findByText('Care Clinic')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Accept invitation' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Sign in (or create an account) with the invited address',
  );
});
