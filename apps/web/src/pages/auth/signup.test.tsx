import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession } from '../../hooks/use-auth';
import { SignupPage } from './signup';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

function fillForm(values: {
  email?: string;
  name?: string;
  password?: string;
  terms?: boolean;
}) {
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: values.email ?? 'owner@firm.test' },
  });
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: values.name ?? 'Owner One' },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: values.password ?? 'a-long-enough-password' },
  });
  if (values.terms !== false) {
    fireEvent.click(screen.getByLabelText(/I accept the terms/));
  }
}

it('submits the happy path with the shared terms version (US1-AS1)', async () => {
  let termsVersionSent: string | null = null;
  server.use(
    http.post('/auth/signup', async ({ request, response }) => {
      const body = await request.json();
      termsVersionSent = body.termsVersion;
      return response(201).json({
        account: testAccount({ email: body.email, emailVerified: false }),
      });
    }),
  );

  renderPage(<SignupPage />);
  fillForm({});
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Account created. Check your email for a verification link',
  );
  expect(termsVersionSent).toBe('2026-06-01');
});

it('renders the shared too_short policy reason before any request', async () => {
  renderPage(<SignupPage />);
  fillForm({ password: 'short' });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

  expect(
    await screen.findByText('Password must be at least 12 characters'),
  ).toBeInTheDocument();
});

it('requires terms acceptance before submitting', async () => {
  renderPage(<SignupPage />);
  fillForm({ terms: false });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

  expect(
    await screen.findByText('You must accept the terms to continue'),
  ).toBeInTheDocument();
});

it('renders the typed compromised reason from a server 400', async () => {
  server.use(
    http.post('/auth/signup', ({ response }) =>
      response.untyped(
        apiError(400, 'PASSWORD_POLICY_VIOLATION', { reason: 'compromised' }),
      ),
    ),
  );

  renderPage(<SignupPage />);
  fillForm({});
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'known-compromised list',
  );
});

it('renders the typed duplicate-email 409 state', async () => {
  server.use(
    http.post('/auth/signup', ({ response }) =>
      response.untyped(apiError(409, 'EMAIL_ALREADY_REGISTERED')),
    ),
  );

  renderPage(<SignupPage />);
  fillForm({});
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'An account with this email already exists.',
  );
});
