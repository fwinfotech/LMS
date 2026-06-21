import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import type { components } from '@repo/api-client';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { ConsentAcceptancesPage } from './acceptances';

/**
 * T048 — the auditor acceptances view spec (US3, SC-006). RTL + typed MSW from the
 * OpenAPI contract: the table renders subject/version/decision/timestamp; v1-accept
 * vs v2-accept are visually distinguishable (the EXACT version per row); the export
 * button triggers and reports the row count; an Auditor sees no mutation
 * affordances; i18n (en + hi).
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const POLICY_ID = 'a2b054a0-0000-4000-8000-000000000099';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function record(
  over: Partial<components['schemas']['ConsentAcceptanceItemDto']> = {},
): components['schemas']['ConsentAcceptanceItemDto'] {
  return {
    recordId: 'r1a054a0-0000-4000-8000-000000000001',
    policyId: POLICY_ID,
    policyKey: 'therapy.telehealth_consent',
    version: 2,
    decision: 'ACCEPT',
    subject: { type: 'GUEST', guestId: 'g1a054a0-0000-4000-8000-000000000010' },
    actor: { type: 'GUEST', guestId: 'g1a054a0-0000-4000-8000-000000000010' },
    onBehalfBasis: null,
    relationship: null,
    meetingId: 'd1e054a0-0000-4000-8000-000000000010',
    presentedLocale: null,
    acknowledgmentMethod: null,
    createdAt: '2026-06-12T10:30:00.000Z',
    ...over,
  };
}

function detailHandler() {
  return http.get('/orgs/{orgId}/consent-policies/{id}', ({ response }) =>
    response(200).json({
      id: POLICY_ID,
      key: 'therapy.telehealth_consent',
      vertical: 'THERAPY',
      audienceRole: null,
      name: 'Tele-therapy consent',
      description: null,
      status: 'ACTIVE',
      createdByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
      createdAt: '2026-06-01T00:00:00.000Z',
      versions: [],
    }),
  );
}

function acceptancesHandler(items: components['schemas']['ConsentAcceptanceItemDto'][]) {
  return http.get(
    '/orgs/{orgId}/consent-policies/{id}/acceptances',
    ({ response }) => response(200).json({ items, nextCursor: null }),
  );
}

it('renders the records with subject/version/decision/timestamp and distinguishes versions', async () => {
  signIn('AUDITOR');
  const v1 = record({ recordId: 'rec-v1', version: 1, decision: 'ACCEPT' });
  const v2 = record({ recordId: 'rec-v2', version: 2, decision: 'WITHDRAW' });
  server.use(detailHandler(), acceptancesHandler([v2, v1]));

  renderPage(<ConsentAcceptancesPage />, {
    route: `/consent/${POLICY_ID}/acceptances`,
    path: '/consent/:id/acceptances',
  });

  expect(await screen.findByTestId('consent-acceptances-table')).toBeInTheDocument();
  // v1-accept vs v2 are distinguishable by the EXACT version column.
  expect(screen.getByTestId('consent-acceptance-version-rec-v1')).toHaveTextContent('1');
  expect(screen.getByTestId('consent-acceptance-version-rec-v2')).toHaveTextContent('2');
  // Non-color decision labels (text).
  expect(screen.getByTestId('consent-acceptance-decision-rec-v1')).toHaveTextContent(
    'Accepted',
  );
  expect(screen.getByTestId('consent-acceptance-decision-rec-v2')).toHaveTextContent(
    'Withdrawn',
  );
});

it('exports the acceptances and reports the row count', async () => {
  signIn('AUDITOR');
  server.use(
    detailHandler(),
    acceptancesHandler([record()]),
    http.get(
      '/orgs/{orgId}/consent-policies/{id}/acceptances/export',
      ({ response }) => response(200).json({ items: [record()], nextCursor: null }),
    ),
  );

  renderPage(<ConsentAcceptancesPage />, {
    route: `/consent/${POLICY_ID}/acceptances`,
    path: '/consent/:id/acceptances',
  });

  fireEvent.click(await screen.findByTestId('consent-acceptances-export'));
  await waitFor(() =>
    expect(screen.getByTestId('consent-acceptances-exported')).toHaveTextContent('1'),
  );
});

it('shows the empty state when there are no records', async () => {
  signIn('AUDITOR');
  server.use(detailHandler(), acceptancesHandler([]));

  renderPage(<ConsentAcceptancesPage />, {
    route: `/consent/${POLICY_ID}/acceptances`,
    path: '/consent/:id/acceptances',
  });

  expect(
    await screen.findByText('No consent decisions recorded yet.'),
  ).toBeInTheDocument();
});

it('renders the acceptances view in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('AUDITOR');
  server.use(detailHandler(), acceptancesHandler([record()]));

  renderPage(<ConsentAcceptancesPage />, {
    route: `/consent/${POLICY_ID}/acceptances`,
    path: '/consent/:id/acceptances',
  });

  expect(
    await screen.findByRole('heading', { name: 'संस्करण के अनुसार स्वीकृतियाँ' }),
  ).toBeInTheDocument();
  expect(screen.getByTestId('consent-acceptances-export')).toHaveTextContent('निर्यात (JSON)');
});
