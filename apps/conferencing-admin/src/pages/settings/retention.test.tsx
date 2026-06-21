import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import i18n from '../../i18n';
import { http, server, testAccount, testRetentionItem, testRetentionList } from '../../test/msw';
import { renderPage } from '../../test/render';
import { RetentionPage } from './retention';

/**
 * T053 — the per-data-class retention editor (US4). RTL + typed MSW: renders all five
 * classes, rejects an out-of-bounds value client-side (no round-trip), submits a valid
 * value, and is read-only for an Auditor.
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

function listHandler() {
  return http.get('/orgs/{orgId}/admin/retention', ({ response }) =>
    response(200).json(testRetentionList()),
  );
}

it('renders all five data classes', async () => {
  signIn('OWNER');
  server.use(listHandler());
  renderPage(<RetentionPage />, { route: '/settings/retention' });

  expect(await screen.findByTestId('retention-table')).toBeInTheDocument();
  for (const cls of ['CHAT', 'RECORDING', 'FILE', 'ATTENDANCE', 'AUDIT_LOG']) {
    expect(screen.getByTestId(`retention-row-${cls}`)).toBeInTheDocument();
  }
});

it('rejects an out-of-bounds value client-side (no round-trip)', async () => {
  signIn('OWNER');
  let sawPut = false;
  server.use(
    listHandler(),
    http.put('/orgs/{orgId}/admin/retention/{dataClass}', ({ response }) => {
      sawPut = true;
      return response(200).json(testRetentionItem());
    }),
  );
  renderPage(<RetentionPage />, { route: '/settings/retention' });
  await screen.findByTestId('retention-table');

  fireEvent.click(screen.getByTestId('retention-edit-RECORDING'));
  fireEvent.change(screen.getByTestId('retention-days-RECORDING'), {
    target: { value: '99999' },
  });
  fireEvent.click(screen.getByTestId('retention-save-RECORDING'));

  expect(await screen.findByTestId('retention-error-RECORDING')).toBeInTheDocument();
  expect(sawPut).toBe(false);
});

it('submits a valid value via the PUT', async () => {
  signIn('OWNER');
  let sawDays: number | null = null;
  server.use(
    listHandler(),
    http.put('/orgs/{orgId}/admin/retention/{dataClass}', async ({ request, response }) => {
      const body = (await request.json()) as { retentionDays?: number };
      sawDays = body.retentionDays ?? null;
      return response(200).json(testRetentionItem({ source: 'ORG', retentionDays: 45 }));
    }),
  );
  renderPage(<RetentionPage />, { route: '/settings/retention' });
  await screen.findByTestId('retention-table');

  fireEvent.click(screen.getByTestId('retention-edit-RECORDING'));
  fireEvent.change(screen.getByTestId('retention-days-RECORDING'), {
    target: { value: '45' },
  });
  fireEvent.click(screen.getByTestId('retention-save-RECORDING'));
  await waitFor(() => expect(sawDays).toBe(45));
});

it('is read-only for an Auditor (no retention:manage)', async () => {
  signIn('AUDITOR');
  server.use(listHandler());
  renderPage(<RetentionPage />, { route: '/settings/retention' });
  await screen.findByTestId('retention-table');

  expect(screen.getByText(/Read-only/)).toBeInTheDocument();
  expect(screen.queryByTestId('retention-edit-RECORDING')).not.toBeInTheDocument();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(listHandler());
  renderPage(<RetentionPage />, { route: '/settings/retention' });
  expect(await screen.findByRole('heading', { name: 'डेटा प्रतिधारण' })).toBeInTheDocument();
});
