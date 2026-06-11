import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { SettingsPage } from './index';
import { InvitationsPage } from '../invitations';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signInAs(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

function orgHandler(domains: string[] = ['firm.test']) {
  return http.get('/orgs/{orgId}', ({ response }) =>
    response(200).json({
      organization: {
        id: ORG_ID,
        name: 'Care Clinic',
        invitationValidityDays: 7,
        createdAt: '2026-06-01T00:00:00.000Z',
        domains,
      },
    }),
  );
}

it('adds an allowed domain (US5-AS5)', async () => {
  let addedDomain: unknown = null;
  server.use(
    orgHandler([]),
    http.post('/orgs/{orgId}/domains', async ({ request, response }) => {
      const body = await request.json();
      addedDomain = body.domain;
      return response(201).json({
        domain: { domain: body.domain, createdAt: '2026-06-11T00:00:00.000Z' },
      });
    }),
  );

  signInAs('OWNER');
  renderPage(<SettingsPage />);

  fireEvent.change(await screen.findByLabelText('Domain'), {
    target: { value: 'firm.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add domain' }));

  expect(await screen.findByRole('status')).toHaveTextContent('Domain added.');
  expect(addedDomain).toBe('firm.test');
});

it('renders the typed duplicate-domain 409 state', async () => {
  server.use(
    orgHandler(),
    http.post('/orgs/{orgId}/domains', ({ response }) =>
      response.untyped(apiError(409, 'DOMAIN_ALREADY_LISTED')),
    ),
  );

  signInAs('OWNER');
  renderPage(<SettingsPage />);

  fireEvent.change(await screen.findByLabelText('Domain'), {
    target: { value: 'firm.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add domain' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This domain is already on the list.',
  );
});

it('removes a domain after confirm', async () => {
  let removedDomain: string | null = null;
  server.use(
    orgHandler(['firm.test']),
    http.delete('/orgs/{orgId}/domains/{domain}', ({ params, response }) => {
      removedDomain = params.domain;
      return response(204).empty();
    }),
  );

  signInAs('OWNER');
  renderPage(<SettingsPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

  await waitFor(() => expect(removedDomain).toBe('firm.test'));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Domain removed.',
  );
});

it('validates invitation validity days client-side (1–30, FR-020)', async () => {
  server.use(orgHandler());

  signInAs('OWNER');
  renderPage(<SettingsPage />);

  fireEvent.change(await screen.findByLabelText('Invitation validity (days)'), {
    target: { value: '45' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));

  expect(
    await screen.findByText('Must be between 1 and 30 days'),
  ).toBeInTheDocument();
});

it('rejects an invalid domain label client-side', async () => {
  server.use(orgHandler([]));

  signInAs('OWNER');
  renderPage(<SettingsPage />);

  fireEvent.change(await screen.findByLabelText('Domain'), {
    target: { value: 'not a domain' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add domain' }));

  expect(
    await screen.findByText(/Enter a domain like firm.com/),
  ).toBeInTheDocument();
});

it('surfaces the restricted-invite 409 on the invitations page (US5-AS1)', async () => {
  server.use(
    http.get('/orgs/{orgId}/invitations', ({ response }) =>
      response(200).json({ items: [], nextCursor: null }),
    ),
    http.post('/orgs/{orgId}/invitations', ({ response }) =>
      response.untyped(
        apiError(409, 'ORG_DOMAIN_RESTRICTED', { domain: 'gmail.test' }),
      ),
    ),
  );

  signInAs('OWNER');
  renderPage(<InvitationsPage />);

  fireEvent.change(await screen.findByLabelText('Email address'), {
    target: { value: 'someone@gmail.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'outside the organization’s allowed domains',
  );
});
