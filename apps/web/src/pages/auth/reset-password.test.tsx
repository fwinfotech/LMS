import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { apiError, http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { ResetPasswordPage } from './reset-password';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const ROUTE = { route: '/auth/reset-password?token=reset-tok-1' };

it('sets a compliant new password (US6-AS3)', async () => {
  let sentBody: unknown = null;
  server.use(
    http.post('/auth/password/reset', async ({ request, response }) => {
      sentBody = await request.json();
      return response(200).json({ reset: true });
    }),
  );

  renderPage(<ResetPasswordPage />, ROUTE);
  fireEvent.change(screen.getByLabelText('New password'), {
    target: { value: 'a-long-enough-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Password updated.',
  );
  expect(sentBody).toEqual({
    token: 'reset-tok-1',
    newPassword: 'a-long-enough-password',
  });
});

it('rejects a short password client-side with the shared reason', async () => {
  renderPage(<ResetPasswordPage />, ROUTE);
  fireEvent.change(screen.getByLabelText('New password'), {
    target: { value: 'short' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));

  expect(
    await screen.findByText('Password must be at least 12 characters'),
  ).toBeInTheDocument();
});

it('renders the typed already-used 409 state (US6-AS4)', async () => {
  server.use(
    http.post('/auth/password/reset', ({ response }) =>
      response.untyped(apiError(409, 'TOKEN_ALREADY_USED')),
    ),
  );

  renderPage(<ResetPasswordPage />, ROUTE);
  fireEvent.change(screen.getByLabelText('New password'), {
    target: { value: 'a-long-enough-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This link has already been used.',
  );
});

it('renders the typed expired 409 state (US6-AS4)', async () => {
  server.use(
    http.post('/auth/password/reset', ({ response }) =>
      response.untyped(apiError(409, 'TOKEN_EXPIRED')),
    ),
  );

  renderPage(<ResetPasswordPage />, ROUTE);
  fireEvent.change(screen.getByLabelText('New password'), {
    target: { value: 'a-long-enough-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This link has expired.',
  );
});

it('explains when the token is missing from the link', () => {
  renderPage(<ResetPasswordPage />, { route: '/auth/reset-password' });

  expect(screen.getByRole('alert')).toHaveTextContent(
    'The reset link is incomplete',
  );
});
