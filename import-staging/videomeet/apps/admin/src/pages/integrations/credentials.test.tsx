import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  http,
  server,
  apiError,
  testAccount,
  integrationHandlers,
  testCredentialItem,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { CredentialsPage } from './credentials';

/**
 * T057 — the admin machine-credential page spec (F019/US4). RTL + typed MSW: the
 * list renders (never the secret); the issue form shows the plaintext secret EXACTLY
 * ONCE in a copy-once panel; rotate shows a new secret once; revoke flips the status
 * to a TEXT label; the manage controls are disabled for an Auditor; en + hi resolve.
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

const route = { route: '/integrations/credentials', path: '/integrations/credentials' };

it('lists credentials with status as a TEXT label and never the secret', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<CredentialsPage />, route);

  const table = await screen.findByTestId('credentials-table');
  expect(table).toBeInTheDocument();
  expect(
    screen.getByTestId('credential-status-a9c054a0-0000-4000-8000-000000000201'),
  ).toHaveTextContent('Active');
  // The list never carries a plaintext secret.
  expect(screen.queryByText(/s3cr3t/)).not.toBeInTheDocument();
});

it('issues a credential and shows the plaintext secret EXACTLY ONCE', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<CredentialsPage />, route);
  await screen.findByTestId('credentials-table');

  fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'CRM key' } });
  fireEvent.click(screen.getByTestId('credential-issue-submit'));

  const panel = await screen.findByTestId('credential-secret-panel');
  expect(panel).toHaveTextContent('vmk_live_001.s3cr3t-shown-once-aBcDeFgH');
  expect(panel).toHaveTextContent('shown only once');

  // Dismissing the panel removes the secret from the DOM (never shown again).
  fireEvent.click(screen.getByTestId('credential-secret-panel-dismiss'));
  await waitFor(() =>
    expect(screen.queryByTestId('credential-secret-panel')).not.toBeInTheDocument(),
  );
});

it('rotates a credential and shows a NEW secret once', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<CredentialsPage />, route);
  await screen.findByTestId('credentials-table');

  fireEvent.click(
    screen.getByTestId('credential-rotate-a9c054a0-0000-4000-8000-000000000201'),
  );
  const panel = await screen.findByTestId('credential-secret-panel');
  expect(panel).toHaveTextContent('vmk_live_002.r0t4t3d-shown-once-XyZ');
});

it('revokes a credential (status reflects REVOKED as text)', async () => {
  signIn('OWNER');
  let revoked = false;
  server.use(...integrationHandlers());
  // A second server.use() call takes precedence (MSW prepends each batch), so these
  // overrides win over the happy-path handlers for the same routes.
  server.use(
    http.get('/orgs/{orgId}/integrations/credentials', ({ response }) =>
      response(200).json({
        items: [testCredentialItem({ status: revoked ? 'REVOKED' : 'ACTIVE' })],
        nextCursor: null,
      }),
    ),
    http.post('/orgs/{orgId}/integrations/credentials/{id}/revoke', ({ response }) => {
      revoked = true;
      return response(200).json(testCredentialItem({ status: 'REVOKED', lastUsedAt: null }));
    }),
  );
  renderPage(<CredentialsPage />, route);
  await screen.findByTestId('credentials-table');

  fireEvent.click(
    screen.getByTestId('credential-revoke-a9c054a0-0000-4000-8000-000000000201'),
  );
  await waitFor(() =>
    expect(
      screen.getByTestId('credential-status-a9c054a0-0000-4000-8000-000000000201'),
    ).toHaveTextContent('Revoked'),
  );
});

it('surfaces INTEGRATION_SCOPE_EXCEEDS_ISSUER as a clear error', async () => {
  signIn('ADMIN');
  server.use(...integrationHandlers());
  server.use(
    http.post('/orgs/{orgId}/integrations/credentials', ({ response }) =>
      response.untyped(apiError(403, 'INTEGRATION_SCOPE_EXCEEDS_ISSUER')),
    ),
  );
  renderPage(<CredentialsPage />, route);
  await screen.findByTestId('credentials-table');

  fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'over-scope' } });
  fireEvent.click(screen.getByTestId('credential-issue-submit'));

  expect(
    await screen.findByText(/broader than your own authority/i),
  ).toBeInTheDocument();
});

it('disables the manage controls for an Auditor (read-only)', async () => {
  signIn('AUDITOR');
  server.use(...integrationHandlers());
  renderPage(<CredentialsPage />, route);
  await screen.findByTestId('credentials-table');

  // No issue form for a read-only role; the rotate control is disabled.
  expect(screen.queryByTestId('credential-issue-form')).not.toBeInTheDocument();
  expect(
    screen.getByTestId('credential-rotate-a9c054a0-0000-4000-8000-000000000201'),
  ).toBeDisabled();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<CredentialsPage />, route);
  expect(
    await screen.findByRole('heading', { name: 'मशीन क्रेडेंशियल (API कुंजियाँ)' }),
  ).toBeInTheDocument();
});
