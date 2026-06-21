import type { components } from '@repo/conferencing-api-client';
import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import { http, server, testAccount, testMeeting } from '../../test/msw';
import { renderPage } from '../../test/render';
import { MeetingCreatePage } from './create';

/**
 * T058 — the meeting-creation template picker spec (US1). RTL + typed MSW from the
 * OpenAPI contract: the picker is populated from the selectable-templates list, the
 * therapy option renders with its niche i18n label + a NON-COLOR required-step badge,
 * selecting it flows `templateId` into the `POST …/meetings` body; the empty-list
 * path keeps the "no templates available" note + omits `templateId`; the picker is
 * keyboard-operable (a native <select> + <option>s) and the badges are not color-only.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const TEMPLATE_ID = 'a2b054a0-0000-4000-8000-000000000099';

function signIn(role: OrgRole = 'HOST') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function therapyTemplate(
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

function selectableHandler(templates: components['schemas']['TemplateSummaryDto'][]) {
  return http.get('/orgs/{orgId}/templates/selectable', ({ response }) =>
    response(200).json({ templates }),
  );
}

it('renders the picker with the niche label + a non-color required-step badge, and flows templateId on create (US1)', async () => {
  signIn();
  let body: { templateId?: string } = {};
  server.use(
    selectableHandler([therapyTemplate()]),
    http.post('/orgs/{orgId}/meetings', async ({ request, response }) => {
      body = (await request.json()) as { templateId?: string };
      return response(201).json({
        meeting: testMeeting({ templateId: TEMPLATE_ID }),
        occurrences: [],
        joinLinks: [],
        conflicts: [],
      });
    }),
  );

  renderPage(<MeetingCreatePage />);

  // The picker is a labelled <select> (keyboard-operable) showing the niche label.
  const picker = await screen.findByLabelText('Workflow template');
  expect(picker.tagName).toBe('SELECT');
  expect(
    await screen.findByRole('option', { name: 'Tele-therapy — Tele-therapy session' }),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Templated session' },
  });
  fireEvent.change(screen.getByLabelText('Start time'), {
    target: { value: '2026-06-20T16:00' },
  });
  fireEvent.change(picker, { target: { value: TEMPLATE_ID } });

  // Selecting the template shows its required-step badges with a NON-COLOR cue (text).
  const intakeBadge = await screen.findByTestId('required-step-badge-INTAKE');
  expect(intakeBadge).toHaveTextContent('Intake');
  expect(screen.getByTestId('required-step-badge-CONSENT')).toHaveTextContent('Consent');

  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(await screen.findByText('Meeting created.')).toBeInTheDocument();
  expect(body.templateId).toBe(TEMPLATE_ID);
});

it('omits templateId and shows the empty note when no templates are available (US1-AS3)', async () => {
  signIn();
  let body: Record<string, unknown> = {};
  server.use(
    selectableHandler([]),
    http.post('/orgs/{orgId}/meetings', async ({ request, response }) => {
      body = (await request.json()) as Record<string, unknown>;
      return response(201).json({
        meeting: testMeeting(),
        occurrences: [],
        joinLinks: [],
        conflicts: [],
      });
    }),
  );

  renderPage(<MeetingCreatePage />);

  // The "no template available" note is shown and the picker is disabled.
  expect(await screen.findByText('No templates are available yet.')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Plain session' },
  });
  fireEvent.change(screen.getByLabelText('Start time'), {
    target: { value: '2026-06-20T16:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(await screen.findByText('Meeting created.')).toBeInTheDocument();
  expect('templateId' in body).toBe(false);
});
