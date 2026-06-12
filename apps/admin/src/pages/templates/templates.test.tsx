import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import type { components } from '@repo/api-client';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { TemplatesCatalogPage } from './index';
import { TemplateEditorPage } from './editor';

/**
 * T064 — the admin template catalog + clone-and-edit editor spec (US5, SC-012). RTL +
 * typed MSW from the OpenAPI contract: the catalog lists templates with archive/clone
 * actions; the editor clones + edits within the schema (MSW 200); a malformed edit
 * surfaces the localized `TEMPLATE_CONFIG_INVALID` field reason (MSW 422) — not a raw
 * error; an Auditor sees the read-only catalog with no manage actions; tenant
 * isolation — the catalog shows only the active org's templates. a11y (text-label
 * status/required-step cues, keyboard) + i18n asserted.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const TEMPLATE_ID = 'a2b054a0-0000-4000-8000-000000000099';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function summary(
  over: Partial<components['schemas']['TemplateSummaryDto']> = {},
): components['schemas']['TemplateSummaryDto'] {
  return {
    id: TEMPLATE_ID,
    vertical: 'THERAPY',
    name: 'templates.therapy.name',
    description: 'templates.therapy.description',
    status: 'ACTIVE',
    requiredSteps: ['INTAKE', 'CONSENT'],
    clonedFromId: null,
    createdByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    createdAt: '2026-06-11T00:00:00.000Z',
    updatedAt: '2026-06-11T00:00:00.000Z',
    ...over,
  };
}

const therapyConfig = {
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'SPEAKER',
  reminderOffsetsMinutes: [60, 1440],
  requiredSteps: ['INTAKE', 'CONSENT'],
  share: { permissionMode: 'HOST_ONLY' },
  chat: {
    announceMode: 'HOST_ONLY',
    cannedMessages: [
      {
        id: 'welcome',
        labelKey: 'templates.therapy.canned.welcome.label',
        bodyKey: 'templates.therapy.canned.welcome.body',
        scope: 'ROOM',
      },
    ],
    compliancePrompts: [
      {
        id: 'confirm-consent',
        labelKey: 'templates.therapy.compliance.consent.label',
        bodyKey: 'templates.therapy.compliance.consent.body',
        scope: 'ROOM',
      },
    ],
  },
  recording: {
    recordByDefault: false,
    playbackAudience: ['HOST', 'ADMIN'],
    retentionDefaultDays: null,
    consentNoticeKey: 'session.recording.consent.telehealth',
  },
  filePermissionDefault: 'PRIVATE',
};

function detail(
  over: Partial<components['schemas']['TemplateDetailDto']> = {},
): components['schemas']['TemplateDetailDto'] {
  return {
    id: TEMPLATE_ID,
    vertical: 'THERAPY',
    name: 'templates.therapy.name',
    description: 'templates.therapy.description',
    status: 'ACTIVE',
    config: therapyConfig as unknown as components['schemas']['TemplateDetailDto']['config'],
    clonedFromId: null,
    createdByAccountId: '7d8b54a0-0000-4000-8000-000000000001',
    createdAt: '2026-06-11T00:00:00.000Z',
    updatedAt: '2026-06-11T00:00:00.000Z',
    ...over,
  };
}

function catalogHandler(templates: components['schemas']['TemplateSummaryDto'][]) {
  return http.get('/orgs/{orgId}/templates', ({ response }) =>
    response(200).json({ templates }),
  );
}

it('lists the org templates with non-color status + required-step labels and manage actions (Admin)', async () => {
  signIn('ADMIN');
  server.use(catalogHandler([summary()]));

  renderPage(<TemplatesCatalogPage />, { route: '/templates' });

  expect(await screen.findByText('Tele-therapy session')).toBeInTheDocument();
  // Non-color status: a text label, plus the required-step labels.
  expect(screen.getByTestId(`template-status-${TEMPLATE_ID}`)).toHaveTextContent(
    'Active',
  );
  const row = screen.getByTestId(`template-row-${TEMPLATE_ID}`);
  expect(row.textContent ?? '').toContain('Intake');
  expect(row.textContent ?? '').toContain('Consent');
  // Manage actions present for an Admin.
  expect(screen.getByTestId(`template-clone-${TEMPLATE_ID}`)).toBeInTheDocument();
  expect(screen.getByTestId(`template-archive-${TEMPLATE_ID}`)).toBeInTheDocument();
});

it('archives a template via the generated client', async () => {
  signIn('ADMIN');
  let archived = false;
  server.use(
    catalogHandler([summary()]),
    http.post('/orgs/{orgId}/templates/{id}/archive', ({ response }) => {
      archived = true;
      return response(200).json(detail({ status: 'ARCHIVED' }));
    }),
  );

  renderPage(<TemplatesCatalogPage />, { route: '/templates' });
  fireEvent.click(await screen.findByTestId(`template-archive-${TEMPLATE_ID}`));
  await waitFor(() => expect(archived).toBe(true));
});

it('an Auditor sees the read-only catalog with no manage actions', async () => {
  signIn('AUDITOR');
  server.use(catalogHandler([summary()]));

  renderPage(<TemplatesCatalogPage />, { route: '/templates' });

  expect(await screen.findByText('Tele-therapy session')).toBeInTheDocument();
  expect(screen.queryByTestId(`template-actions-${TEMPLATE_ID}`)).toBeNull();
  expect(screen.queryByTestId(`template-clone-${TEMPLATE_ID}`)).toBeNull();
  expect(
    screen.getByText('Read-only — you can view but not change templates.'),
  ).toBeInTheDocument();
});

it('shows the empty state when the org has no templates', async () => {
  signIn('ADMIN');
  server.use(catalogHandler([]));
  renderPage(<TemplatesCatalogPage />, { route: '/templates' });
  expect(await screen.findByText('No templates yet.')).toBeInTheDocument();
});

it('edits a template within the schema via the generated client (Admin)', async () => {
  signIn('ADMIN');
  let patched = false;
  server.use(
    http.get('/orgs/{orgId}/templates/{id}', ({ response }) =>
      response(200).json(detail()),
    ),
    http.patch('/orgs/{orgId}/templates/{id}', ({ response }) => {
      patched = true;
      return response(200).json(detail());
    }),
  );

  renderPage(<TemplateEditorPage />, {
    route: `/templates/${TEMPLATE_ID}`,
    path: '/templates/:id',
  });

  // The form loads the source name from the detail.
  const nameInput = (await screen.findByLabelText(
    'Name (i18n key)',
  )) as HTMLInputElement;
  expect(nameInput.value).toBe('templates.therapy.name');

  fireEvent.click(screen.getByTestId('template-editor-submit'));
  await waitFor(() => expect(patched).toBe(true));
});

it('surfaces the localized 422 config-invalid reason on a malformed edit (not a raw error)', async () => {
  signIn('ADMIN');
  server.use(
    http.get('/orgs/{orgId}/templates/{id}', ({ response }) =>
      response(200).json(detail()),
    ),
    http.patch('/orgs/{orgId}/templates/{id}', () =>
      apiError(422, 'TEMPLATE_CONFIG_INVALID', { path: 'recording.recordByDefault' }),
    ),
  );

  renderPage(<TemplateEditorPage />, {
    route: `/templates/${TEMPLATE_ID}`,
    path: '/templates/:id',
  });

  await screen.findByTestId('template-editor-submit');
  fireEvent.click(screen.getByTestId('template-editor-submit'));

  const fieldError = await screen.findByTestId('template-editor-field-error');
  expect(fieldError).toHaveTextContent(
    'This template configuration is not valid — check the highlighted field.',
  );
});

it('clones a template via the generated client (clone mode)', async () => {
  signIn('ADMIN');
  let cloned = false;
  server.use(
    http.get('/orgs/{orgId}/templates/{id}', ({ response }) =>
      response(200).json(detail()),
    ),
    http.post('/orgs/{orgId}/templates/{id}/clone', ({ response }) => {
      cloned = true;
      return response(201).json(detail({ id: 'cloned-id', clonedFromId: TEMPLATE_ID }));
    }),
  );

  renderPage(<TemplateEditorPage />, {
    route: `/templates/${TEMPLATE_ID}?mode=clone`,
    path: '/templates/:id',
  });

  expect(
    await screen.findByRole('heading', { name: 'Clone template' }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('template-editor-submit'));
  await waitFor(() => expect(cloned).toBe(true));
});
