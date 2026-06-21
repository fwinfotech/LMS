import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { apiError, http, server, testAccount, testLegalHold } from '../../test/msw';
import { renderPage } from '../../test/render';
import { LegalHoldsPage } from './legal-holds';

/**
 * T054 — the legal-hold administration surface (US5). RTL + typed MSW: lists holds, places
 * a hold, lifts a hold (with confirm), surfaces the 409-on-double-lift, and is read-only for
 * an Auditor.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  vi.restoreAllMocks();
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

function listHandler(items = [testLegalHold()]) {
  return http.get('/orgs/{orgId}/admin/legal-holds', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

it('lists holds with their status as text', async () => {
  signIn('OWNER');
  server.use(listHandler());
  renderPage(<LegalHoldsPage />, { route: '/settings/legal-holds' });

  expect(await screen.findByTestId('legal-holds-table')).toBeInTheDocument();
  expect(
    screen.getByTestId('legal-hold-status-f1a054a0-0000-4000-8000-0000000000f1'),
  ).toHaveTextContent('Active');
});

it('places a hold via the POST', async () => {
  signIn('OWNER');
  let sawScope: string | null = null;
  server.use(
    listHandler([]),
    http.post('/orgs/{orgId}/admin/legal-holds', async ({ request, response }) => {
      const body = (await request.json()) as { scopeId: string };
      sawScope = body.scopeId;
      return response(201).json(testLegalHold());
    }),
  );
  renderPage(<LegalHoldsPage />, { route: '/settings/legal-holds' });
  await screen.findByText('No legal holds.');

  fireEvent.change(screen.getByLabelText('Scope ID'), { target: { value: 'sess-42' } });
  fireEvent.click(screen.getByRole('button', { name: 'Place hold' }));
  await waitFor(() => expect(sawScope).toBe('sess-42'));
});

it('lifts a hold after confirm', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  signIn('OWNER');
  let sawLift = false;
  server.use(
    listHandler(),
    http.post('/orgs/{orgId}/admin/legal-holds/{id}/lift', ({ response }) => {
      sawLift = true;
      return response(200).json(
        testLegalHold({ status: 'LIFTED', liftedAt: '2026-06-13T00:00:00.000Z' }),
      );
    }),
  );
  renderPage(<LegalHoldsPage />, { route: '/settings/legal-holds' });
  fireEvent.click(
    await screen.findByTestId('legal-hold-lift-f1a054a0-0000-4000-8000-0000000000f1'),
  );
  await waitFor(() => expect(sawLift).toBe(true));
});

it('surfaces the 409 on a double-lift', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  signIn('OWNER');
  server.use(
    listHandler(),
    http.post('/orgs/{orgId}/admin/legal-holds/{id}/lift', () =>
      apiError(409, 'LEGAL_HOLD_CONFLICT'),
    ),
  );
  renderPage(<LegalHoldsPage />, { route: '/settings/legal-holds' });
  fireEvent.click(
    await screen.findByTestId('legal-hold-lift-f1a054a0-0000-4000-8000-0000000000f1'),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('already been lifted');
});

it('is read-only for an Auditor (no legalhold:manage)', async () => {
  signIn('AUDITOR');
  server.use(listHandler());
  renderPage(<LegalHoldsPage />, { route: '/settings/legal-holds' });
  await screen.findByTestId('legal-holds-table');

  expect(screen.getByText(/Read-only/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Place hold' })).not.toBeInTheDocument();
  expect(
    screen.queryByTestId('legal-hold-lift-f1a054a0-0000-4000-8000-0000000000f1'),
  ).not.toBeInTheDocument();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(listHandler());
  renderPage(<LegalHoldsPage />, { route: '/settings/legal-holds' });
  expect(await screen.findByRole('heading', { name: 'कानूनी होल्ड' })).toBeInTheDocument();
});
