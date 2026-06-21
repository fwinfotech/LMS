import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
  http,
  server,
  testAccount,
  testDelegation,
  testMember,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { DelegationsPage } from './index';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const HOST_ID = '7d8b54a0-0000-4000-8000-000000000002';
const ASSISTANT_ID = '7d8b54a0-0000-4000-8000-000000000003';

function signIn(role: OrgRole = 'ADMIN') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

function membersHandler() {
  return http.get('/orgs/{orgId}/members', ({ response }) =>
    response(200).json({
      items: [
        testMember({ accountId: HOST_ID, displayName: 'Dr Host', role: 'HOST' }),
        testMember({
          id: 'b6f054a0-0000-4000-8000-00000000000c',
          accountId: ASSISTANT_ID,
          displayName: 'Asst Ada',
          role: 'ASSISTANT',
        }),
      ],
      nextCursor: null,
    }),
  );
}

function delegationsHandler(items = [testDelegation()]) {
  return http.get('/orgs/{orgId}/delegations', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

it('grants a delegation from host + assistant pickers (US8-AS1)', async () => {
  signIn();
  let body: { hostAccountId?: string; assistantAccountId?: string } = {};
  server.use(
    membersHandler(),
    delegationsHandler([]),
    http.post('/orgs/{orgId}/delegations', async ({ request, response }) => {
      body = (await request.json()) as typeof body;
      return response(201).json({ delegation: testDelegation() });
    }),
  );

  renderPage(<DelegationsPage />);

  // Pickers populate from active members, honoring host-capable roles — wait
  // for the option to appear before selecting it.
  await screen.findByRole('option', { name: /Dr Host/ });
  fireEvent.change(screen.getByLabelText('Practitioner (host)'), {
    target: { value: HOST_ID },
  });
  fireEvent.change(screen.getByLabelText('Assistant'), {
    target: { value: ASSISTANT_ID },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Grant delegation' }));

  expect(await screen.findByText('Delegation granted.')).toBeInTheDocument();
  expect(body).toEqual({
    hostAccountId: HOST_ID,
    assistantAccountId: ASSISTANT_ID,
  });
});

it('renders the MFA-enrollment prompt on a 403 MFA gate (FR-028)', async () => {
  signIn();
  server.use(
    membersHandler(),
    delegationsHandler([]),
    http.post('/orgs/{orgId}/delegations', ({ response }) =>
      response.untyped(apiError(403, 'MFA_ENROLLMENT_REQUIRED')),
    ),
  );

  renderPage(<DelegationsPage />);

  await screen.findByRole('option', { name: /Dr Host/ });
  fireEvent.change(screen.getByLabelText('Practitioner (host)'), {
    target: { value: HOST_ID },
  });
  fireEvent.change(screen.getByLabelText('Assistant'), {
    target: { value: ASSISTANT_ID },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Grant delegation' }));

  expect(
    await screen.findByText(/enroll in two-factor authentication first/i),
  ).toBeInTheDocument();
});

it('lists delegations and revokes with confirmation (US8-AS3)', async () => {
  signIn();
  let revoked = false;
  server.use(
    membersHandler(),
    delegationsHandler(),
    http.delete(
      '/orgs/{orgId}/delegations/{delegationId}',
      ({ response }) => {
        revoked = true;
        return response(204).empty();
      },
    ),
  );

  renderPage(<DelegationsPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

  expect(await screen.findByText('Delegation revoked.')).toBeInTheDocument();
  expect(revoked).toBe(true);
});

it('surfaces a typed 409 already-revoked error', async () => {
  signIn();
  server.use(
    membersHandler(),
    delegationsHandler(),
    http.delete('/orgs/{orgId}/delegations/{delegationId}', ({ response }) =>
      response.untyped(apiError(409, 'INVALID_MEETING_STATE')),
    ),
  );

  renderPage(<DelegationsPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

  expect(
    await screen.findByText(
      'This meeting can no longer be changed in its current state.',
    ),
  ).toBeInTheDocument();
});
