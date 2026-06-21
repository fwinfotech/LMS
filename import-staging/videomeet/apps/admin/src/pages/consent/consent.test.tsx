import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import type { components } from '@repo/api-client';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { ConsentPoliciesPage } from './index';
import { ConsentPolicyEditorPage } from './editor';

/**
 * T040 — the admin consent catalog + editor spec (US2). RTL + typed MSW from the
 * OpenAPI contract: the catalog lists policies with latest/effective version columns
 * + manage actions; the editor authors a policy (MSW 201) and publishes a new
 * version (MSW 200); a non-monotonic version surfaces the localized
 * `CONSENT_VERSION_CONFLICT` (MSW 409) — not a raw error; an Auditor sees the
 * read-only catalog with no author/version/retire controls (SC-007); i18n (en + hi).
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

function summary(
  over: Partial<components['schemas']['ConsentPolicySummaryDto']> = {},
): components['schemas']['ConsentPolicySummaryDto'] {
  return {
    id: POLICY_ID,
    key: 'therapy.telehealth_consent',
    vertical: 'THERAPY',
    audienceRole: null,
    name: 'Tele-therapy consent',
    status: 'ACTIVE',
    latestVersion: 2,
    latestEffectiveFrom: '2026-06-10T00:00:00.000Z',
    currentlyEffectiveVersion: 2,
    ...over,
  };
}

function detail(
  over: Partial<components['schemas']['ConsentPolicyDetailDto']> = {},
): components['schemas']['ConsentPolicyDetailDto'] {
  return {
    id: POLICY_ID,
    key: 'therapy.telehealth_consent',
    vertical: 'THERAPY',
    audienceRole: null,
    name: 'Tele-therapy consent',
    description: null,
    status: 'ACTIVE',
    createdByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    createdAt: '2026-06-01T00:00:00.000Z',
    versions: [
      {
        id: 'v1a054a0-0000-4000-8000-000000000001',
        version: 1,
        effectiveFrom: '2026-06-01T00:00:00.000Z',
        bodyI18nKey: 'consent.therapy.telehealth.body.v1',
        bodyByLocale: null,
        acknowledgmentLabelI18nKey: 'consent.therapy.telehealth.ack',
        publishedByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
        createdAt: '2026-06-01T00:00:00.000Z',
      },
    ],
    ...over,
  };
}

function catalogHandler(policies: components['schemas']['ConsentPolicySummaryDto'][]) {
  return http.get('/orgs/{orgId}/consent-policies', ({ response }) =>
    response(200).json({ policies }),
  );
}

it('lists policies with version columns + manage actions (Admin)', async () => {
  signIn('ADMIN');
  server.use(catalogHandler([summary()]));

  renderPage(<ConsentPoliciesPage />, { route: '/consent' });

  expect(await screen.findByText('Tele-therapy consent')).toBeInTheDocument();
  expect(screen.getByTestId(`consent-status-${POLICY_ID}`)).toHaveTextContent('Active');
  expect(screen.getByTestId(`consent-effective-${POLICY_ID}`)).toHaveTextContent('2');
  // Manage affordances present for an Admin.
  expect(screen.getByTestId('consent-new')).toBeInTheDocument();
  expect(screen.getByTestId(`consent-retire-${POLICY_ID}`)).toBeInTheDocument();
});

it('an Auditor sees the read-only catalog with no author/version/retire controls', async () => {
  signIn('AUDITOR');
  server.use(catalogHandler([summary()]));

  renderPage(<ConsentPoliciesPage />, { route: '/consent' });

  expect(await screen.findByText('Tele-therapy consent')).toBeInTheDocument();
  expect(screen.queryByTestId('consent-new')).toBeNull();
  expect(screen.queryByTestId(`consent-actions-${POLICY_ID}`)).toBeNull();
  expect(screen.queryByTestId(`consent-retire-${POLICY_ID}`)).toBeNull();
  // The acceptances (read) link is still available to the Auditor.
  expect(screen.getByTestId(`consent-acceptances-${POLICY_ID}`)).toBeInTheDocument();
});

it('shows the empty state when the org has no consent policies', async () => {
  signIn('ADMIN');
  server.use(catalogHandler([]));
  renderPage(<ConsentPoliciesPage />, { route: '/consent' });
  expect(await screen.findByText('No consent policies yet.')).toBeInTheDocument();
});

it('authors a policy + v1 via the generated client (Admin)', async () => {
  signIn('ADMIN');
  let created = false;
  server.use(
    http.post('/orgs/{orgId}/consent-policies', ({ response }) => {
      created = true;
      return response(201).json(detail());
    }),
  );

  renderPage(<ConsentPolicyEditorPage />, { route: '/consent/new', path: '/consent/new' });

  fireEvent.change(await screen.findByLabelText('Policy key'), {
    target: { value: 'therapy.telehealth_consent' },
  });
  fireEvent.change(screen.getByLabelText('Name'), {
    target: { value: 'Tele-therapy consent' },
  });
  fireEvent.change(screen.getByLabelText('Notice body (i18n key)'), {
    target: { value: 'consent.therapy.telehealth.body.v1' },
  });
  fireEvent.change(screen.getByLabelText('Acknowledgment label (i18n key)'), {
    target: { value: 'consent.therapy.telehealth.ack' },
  });

  fireEvent.click(screen.getByTestId('consent-create-submit'));
  await waitFor(() => expect(created).toBe(true));
});

it('publishes a new version on an existing policy (Admin)', async () => {
  signIn('ADMIN');
  let published = false;
  server.use(
    http.get('/orgs/{orgId}/consent-policies/{id}', ({ response }) =>
      response(200).json(detail()),
    ),
    http.post('/orgs/{orgId}/consent-policies/{id}/versions', ({ response }) => {
      published = true;
      return response(201).json(detail());
    }),
  );

  renderPage(<ConsentPolicyEditorPage />, {
    route: `/consent/${POLICY_ID}`,
    path: '/consent/:id',
  });

  // The version-number field defaults to the next monotonic value (2).
  const versionInput = (await screen.findByLabelText(
    'Version number',
  )) as HTMLInputElement;
  expect(versionInput.value).toBe('2');

  fireEvent.change(screen.getByLabelText('Notice body (i18n key)'), {
    target: { value: 'consent.therapy.telehealth.body.v2' },
  });
  fireEvent.change(screen.getByLabelText('Acknowledgment label (i18n key)'), {
    target: { value: 'consent.therapy.telehealth.ack' },
  });
  fireEvent.click(screen.getByTestId('consent-publish-submit'));
  await waitFor(() => expect(published).toBe(true));
});

it('surfaces the localized 409 version-conflict on a non-monotonic version (not a raw error)', async () => {
  signIn('ADMIN');
  server.use(
    http.get('/orgs/{orgId}/consent-policies/{id}', ({ response }) =>
      response(200).json(detail()),
    ),
    http.post('/orgs/{orgId}/consent-policies/{id}/versions', () =>
      apiError(409, 'CONSENT_VERSION_CONFLICT'),
    ),
  );

  renderPage(<ConsentPolicyEditorPage />, {
    route: `/consent/${POLICY_ID}`,
    path: '/consent/:id',
  });

  await screen.findByTestId('consent-publish-submit');
  fireEvent.change(screen.getByLabelText('Notice body (i18n key)'), {
    target: { value: 'consent.therapy.telehealth.body.v2' },
  });
  fireEvent.change(screen.getByLabelText('Acknowledgment label (i18n key)'), {
    target: { value: 'consent.therapy.telehealth.ack' },
  });
  fireEvent.click(screen.getByTestId('consent-publish-submit'));

  const err = await screen.findByTestId('consent-editor-error');
  expect(err).toHaveTextContent('The version number must increase');
});

it('retires a policy via the generated client (Admin)', async () => {
  signIn('ADMIN');
  let retired = false;
  server.use(
    catalogHandler([summary()]),
    http.post('/orgs/{orgId}/consent-policies/{id}/retire', ({ response }) => {
      retired = true;
      return response(200).json(detail({ status: 'RETIRED' }));
    }),
  );

  renderPage(<ConsentPoliciesPage />, { route: '/consent' });
  fireEvent.click(await screen.findByTestId(`consent-retire-${POLICY_ID}`));
  await waitFor(() => expect(retired).toBe(true));
});

it('renders the catalog in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('ADMIN');
  server.use(catalogHandler([summary()]));

  renderPage(<ConsentPoliciesPage />, { route: '/consent' });

  expect(
    await screen.findByRole('heading', { name: 'सहमति नीतियाँ' }),
  ).toBeInTheDocument();
  // Wait for the catalog row to load before asserting the localized status cell.
  expect(
    await screen.findByTestId(`consent-status-${POLICY_ID}`),
  ).toHaveTextContent('सक्रिय');
});
