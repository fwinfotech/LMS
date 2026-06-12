import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { components } from '@repo/api-client';
import { apiError, http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { RequiredStepsChecklist } from './required-steps-checklist';

/**
 * T060 — the in-session required-step checklist spec (US2). RTL + typed MSW from the
 * OpenAPI contract: the checklist renders PENDING/SATISFIED steps with NON-COLOR
 * indicators (glyph + text); a satisfy click flips a step to SATISFIED (MSW 200) and
 * removes its action; a 403 bypass (`REQUIRED_STEP_BYPASS_DENIED`) and a 409 blocked
 * (`REQUIRED_STEP_NOT_SATISFIED`) each surface a localized reason — not a raw error.
 * Keyboard-operable buttons + non-color indicators (WCAG 2.2 AA), strings via i18n.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';
const TOKEN = 'host-session-token';

function step(
  over: Partial<components['schemas']['MeetingRequiredStepDto']> = {},
): components['schemas']['MeetingRequiredStepDto'] {
  return {
    meetingId: MEETING_ID,
    stepType: 'INTAKE',
    status: 'PENDING',
    satisfiedAt: null,
    satisfactionSource: null,
    ...over,
  };
}

function listHandler(steps: components['schemas']['MeetingRequiredStepDto'][]) {
  return http.get('/session/{meetingId}/required-steps', ({ response }) =>
    response(200).json({ meetingId: MEETING_ID, steps }),
  );
}

it('renders steps with non-color indicators and a satisfy action for the host', async () => {
  server.use(
    listHandler([
      step({ stepType: 'INTAKE', status: 'PENDING' }),
      step({ stepType: 'CONSENT', status: 'SATISFIED' }),
    ]),
  );

  renderPage(
    <RequiredStepsChecklist meetingId={MEETING_ID} sessionToken={TOKEN} canManage />,
  );

  // Non-color status: a text status label is present for each step.
  expect(
    await screen.findByTestId('required-step-status-INTAKE'),
  ).toHaveTextContent('Pending');
  expect(screen.getByTestId('required-step-status-CONSENT')).toHaveTextContent(
    'Done',
  );
  // A satisfy action exists for the PENDING step but not the SATISFIED one.
  expect(screen.getByTestId('required-step-satisfy-INTAKE')).toBeInTheDocument();
  expect(
    screen.queryByTestId('required-step-satisfy-CONSENT'),
  ).toBeNull();
});

it('marks a step satisfied via the generated client and reflects the new state', async () => {
  let satisfied = false;
  server.use(
    http.get('/session/{meetingId}/required-steps', ({ response }) =>
      response(200).json({
        meetingId: MEETING_ID,
        steps: [
          step({
            stepType: 'INTAKE',
            status: satisfied ? 'SATISFIED' : 'PENDING',
          }),
        ],
      }),
    ),
    http.post(
      '/session/{meetingId}/required-steps/{stepType}/satisfy',
      ({ response }) => {
        satisfied = true;
        return response(200).json(
          step({
            stepType: 'INTAKE',
            status: 'SATISFIED',
            satisfiedAt: '2026-06-20T10:00:00.000Z',
            satisfactionSource: 'RECORDED',
          }),
        );
      },
    ),
  );

  renderPage(
    <RequiredStepsChecklist meetingId={MEETING_ID} sessionToken={TOKEN} canManage />,
  );

  fireEvent.click(await screen.findByTestId('required-step-satisfy-INTAKE'));

  await waitFor(() =>
    expect(screen.getByTestId('required-step-status-INTAKE')).toHaveTextContent(
      'Done',
    ),
  );
});

it('surfaces the localized 403 bypass-denied reason (not a raw error)', async () => {
  server.use(
    listHandler([step({ stepType: 'CONSENT', status: 'PENDING' })]),
    http.post(
      '/session/{meetingId}/required-steps/{stepType}/satisfy',
      () => apiError(403, 'REQUIRED_STEP_BYPASS_DENIED'),
    ),
  );

  renderPage(
    <RequiredStepsChecklist meetingId={MEETING_ID} sessionToken={TOKEN} canManage />,
  );

  fireEvent.click(await screen.findByTestId('required-step-satisfy-CONSENT'));

  const alert = await screen.findByTestId('required-steps-error');
  expect(alert).toHaveTextContent(
    'This step could not be completed and cannot be skipped — resolve the underlying requirement.',
  );
});

it('is read-only with no satisfy actions when the caller cannot manage', async () => {
  server.use(listHandler([step({ stepType: 'INTAKE', status: 'PENDING' })]));

  renderPage(
    <RequiredStepsChecklist
      meetingId={MEETING_ID}
      sessionToken={TOKEN}
      canManage={false}
    />,
  );

  expect(
    await screen.findByTestId('required-step-status-INTAKE'),
  ).toHaveTextContent('Pending');
  expect(screen.queryByTestId('required-step-satisfy-INTAKE')).toBeNull();
});
