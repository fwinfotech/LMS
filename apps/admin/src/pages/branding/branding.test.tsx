import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
  http,
  server,
  testAccount,
  testBrandingSettings,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { BrandingPage } from './index';

/**
 * T036 — the branding editor (US3). RTL + typed MSW from the OpenAPI contract:
 * renders the REAL editor (no placeholder) within the console shell; a palette change
 * drives the live preview incl. an accessibility-adjustment notice when clamped; Save
 * calls PUT and confirms; a non-admin (Auditor) sees a read-only editor with no Save.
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

function getHandler(over: Parameters<typeof testBrandingSettings>[0] = {}) {
  return http.get('/orgs/{orgId}/admin/branding', ({ response }) =>
    response(200).json(testBrandingSettings(over)),
  );
}

it('renders the real editor (no placeholder) within the console shell', async () => {
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<BrandingPage />, { route: '/branding' });

  expect(
    await screen.findByRole('heading', { name: 'Branding' }),
  ).toBeInTheDocument();
  expect(screen.queryByTestId('branding-placeholder')).not.toBeInTheDocument();
  // The console nav (014 shell) is intact.
  expect(screen.getByRole('navigation')).toBeInTheDocument();
  // The live preview is present.
  expect(await screen.findByTestId('branding-preview')).toBeInTheDocument();
});

it('drives the live preview with a contrast-adjustment notice when clamped (US3-AS2)', async () => {
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<BrandingPage />, { route: '/branding' });
  await screen.findByTestId('branding-preview');

  // A pale-yellow primary on white cannot meet AA as essential UI → the engine
  // clamps the applied `primary` and reports an adjustment (client-side, no network).
  fireEvent.change(screen.getByLabelText('Primary color'), {
    target: { value: '#fff176' },
  });

  expect(await screen.findByTestId('branding-adjustments')).toBeInTheDocument();
  // The palette is still recoverable → save remains enabled and the safe note shows.
  expect(screen.getByTestId('branding-safe')).toBeInTheDocument();
});

it('saves via PUT and shows the audited-save confirmation (US3-AS3)', async () => {
  signIn('OWNER');
  let sawPut = false;
  server.use(
    getHandler(),
    http.put('/orgs/{orgId}/admin/branding', ({ response }) => {
      sawPut = true;
      return response(200).json(testBrandingSettings({ source: 'ORG' }));
    }),
  );
  renderPage(<BrandingPage />, { route: '/branding' });
  await screen.findByTestId('branding-preview');

  fireEvent.click(screen.getByRole('button', { name: 'Save branding' }));
  await waitFor(() => expect(sawPut).toBe(true));
  expect(await screen.findByText(/recorded in the audit log/)).toBeInTheDocument();
});

it('shows a read-only editor with no Save for an Auditor (US3-AS4)', async () => {
  signIn('AUDITOR');
  server.use(getHandler({ source: 'ORG' }));
  renderPage(<BrandingPage />, { route: '/branding' });

  expect(await screen.findByText(/Read-only/)).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Save branding' }),
  ).not.toBeInTheDocument();
  // The primary color field renders but is disabled.
  expect(screen.getByLabelText('Primary color')).toBeDisabled();
});

it('surfaces a 422 BRANDING_PALETTE_UNSAFE on save (typed error state)', async () => {
  signIn('OWNER');
  server.use(
    getHandler(),
    http.put('/orgs/{orgId}/admin/branding', ({ response }) =>
      response.untyped(apiError(422, 'BRANDING_PALETTE_UNSAFE')),
    ),
  );
  renderPage(<BrandingPage />, { route: '/branding' });
  await screen.findByTestId('branding-preview');

  fireEvent.click(screen.getByRole('button', { name: 'Save branding' }));
  expect(
    await screen.findByText(/cannot meet accessibility contrast/),
  ).toBeInTheDocument();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(getHandler());
  renderPage(<BrandingPage />, { route: '/branding' });
  expect(
    await screen.findByRole('heading', { name: 'ब्रांडिंग' }),
  ).toBeInTheDocument();
});
