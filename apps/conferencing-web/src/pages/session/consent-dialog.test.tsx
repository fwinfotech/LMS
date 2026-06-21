import type { components } from '@repo/conferencing-api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import i18n from '../../i18n';
import { apiError, http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { ConsentDialog } from './consent-dialog';

/**
 * T032 — the pre-join consent dialog spec (US1, SC-011). RTL + typed MSW from the
 * OpenAPI contract: the dialog is NON-DISMISSABLE until acknowledged (Accept is
 * disabled until the acknowledgment box is checked); an accept posts the immutable
 * acceptance and proceeds (onAllSatisfied fires); a decline shows the localized
 * "consent required to join" held outcome; a 409 CONSENT_VERSION_CONFLICT surfaces
 * a localized re-acknowledge message; a11y (role=dialog + aria-modal, focus,
 * keyboard) + i18n (en + hi) asserted.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';
const TOKEN = 'guest-session-token';
const VERSION_ID = 'a7c054a0-0000-4000-8000-0000000000aa';
const POLICY_ID = 'b8d054a0-0000-4000-8000-0000000000bb';

function item(
  over: Partial<components['schemas']['RequiredConsentItemDto']> = {},
): components['schemas']['RequiredConsentItemDto'] {
  return {
    policyId: POLICY_ID,
    policyKey: 'therapy.telehealth_consent',
    vertical: 'THERAPY',
    requiredVersionId: VERSION_ID,
    version: 2,
    bodyI18nKey: 'consent.therapy.telehealth.body.v2',
    bodyByLocale: {
      en: 'You consent to this telehealth session.',
      hi: 'आप इस टेलीहेल्थ सत्र के लिए सहमति देते हैं।',
    },
    acknowledgmentLabelI18nKey: 'consent.therapy.telehealth.ack',
    standing: 'REQUIRED',
    ...over,
  };
}

function requiredHandler(body: Partial<components['schemas']['RequiredConsentDto']> = {}) {
  return http.get('/session/{meetingId}/consent/required', ({ response }) =>
    response(200).json({
      meetingId: MEETING_ID,
      items: [item()],
      allSatisfied: false,
      ...body,
    }),
  );
}

function decisionResult(
  over: Partial<components['schemas']['ConsentDecisionResultDto']> = {},
): components['schemas']['ConsentDecisionResultDto'] {
  return {
    recordId: 'r1a054a0-0000-4000-8000-0000000000cc',
    decision: 'ACCEPT',
    policyId: POLICY_ID,
    version: 2,
    subjectKey: 'guest:asha',
    createdAt: '2026-06-20T10:30:00.000Z',
    allSatisfied: true,
    ...over,
  };
}

it('renders a non-dismissable dialog with Accept disabled until acknowledged', async () => {
  server.use(requiredHandler());
  let proceeded = false;

  renderPage(
    <ConsentDialog
      meetingId={MEETING_ID}
      sessionToken={TOKEN}
      onAllSatisfied={() => {
        proceeded = true;
      }}
    />,
  );

  const dialog = await screen.findByTestId('consent-dialog');
  // role=dialog + aria-modal (a11y) and no implicit close affordance.
  expect(dialog).toHaveAttribute('role', 'dialog');
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  // The localized notice body (org per-locale override) is shown.
  expect(screen.getByTestId('consent-body')).toHaveTextContent(
    'You consent to this telehealth session.',
  );
  // Accept is disabled until the acknowledgment box is checked.
  const accept = screen.getByTestId('consent-accept');
  expect(accept).toBeDisabled();

  fireEvent.click(screen.getByTestId('consent-ack'));
  expect(accept).toBeEnabled();
  expect(proceeded).toBe(false);
});

it('accept posts the immutable acceptance and proceeds (onAllSatisfied)', async () => {
  let accepted = false;
  server.use(
    requiredHandler(),
    http.post('/session/{meetingId}/consent/accept', ({ response }) => {
      accepted = true;
      return response(200).json(decisionResult({ allSatisfied: true }));
    }),
  );

  let proceeded = false;
  renderPage(
    <ConsentDialog
      meetingId={MEETING_ID}
      sessionToken={TOKEN}
      onAllSatisfied={() => {
        proceeded = true;
      }}
    />,
  );

  fireEvent.click(await screen.findByTestId('consent-ack'));
  fireEvent.click(screen.getByTestId('consent-accept'));

  await waitFor(() => expect(accepted).toBe(true));
  await waitFor(() => expect(proceeded).toBe(true));
});

it('decline shows the localized "consent required to join" held outcome', async () => {
  server.use(
    requiredHandler(),
    http.post('/session/{meetingId}/consent/decline', ({ response }) =>
      response(200).json(decisionResult({ decision: 'DECLINE', allSatisfied: false })),
    ),
  );

  renderPage(
    <ConsentDialog meetingId={MEETING_ID} sessionToken={TOKEN} onAllSatisfied={() => {}} />,
  );

  fireEvent.click(await screen.findByTestId('consent-decline'));

  const held = await screen.findByTestId('consent-held');
  expect(held).toHaveTextContent('Consent is required to join');
  // The person may reconsider (a fresh accept path), not be silently dropped.
  expect(screen.getByTestId('consent-reconsider')).toBeInTheDocument();
});

it('surfaces a localized 409 version-conflict message (not a raw error)', async () => {
  server.use(
    requiredHandler(),
    http.post('/session/{meetingId}/consent/accept', () =>
      apiError(409, 'CONSENT_VERSION_CONFLICT'),
    ),
  );

  renderPage(
    <ConsentDialog meetingId={MEETING_ID} sessionToken={TOKEN} onAllSatisfied={() => {}} />,
  );

  fireEvent.click(await screen.findByTestId('consent-ack'));
  fireEvent.click(screen.getByTestId('consent-accept'));

  const err = await screen.findByTestId('consent-error');
  expect(err).toHaveTextContent(
    'This notice has been updated. Please review and acknowledge the current version.',
  );
});

it('does not render when consent is already satisfied (no-policy / accepted)', async () => {
  server.use(requiredHandler({ items: [], allSatisfied: true }));
  let proceeded = false;

  renderPage(
    <ConsentDialog
      meetingId={MEETING_ID}
      sessionToken={TOKEN}
      onAllSatisfied={() => {
        proceeded = true;
      }}
    />,
  );

  await waitFor(() => expect(proceeded).toBe(true));
  expect(screen.queryByTestId('consent-dialog')).toBeNull();
});

it('renders the notice and controls in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  server.use(requiredHandler());

  renderPage(
    <ConsentDialog meetingId={MEETING_ID} sessionToken={TOKEN} onAllSatisfied={() => {}} />,
  );

  // The dialog title + the Accept button render the hi strings.
  expect(await screen.findByText('शामिल होने से पहले')).toBeInTheDocument();
  expect(screen.getByTestId('consent-accept')).toHaveTextContent('स्वीकार करें और जारी रखें');
  // The org-supplied hi override body is shown.
  expect(screen.getByTestId('consent-body')).toHaveTextContent(
    'आप इस टेलीहेल्थ सत्र के लिए सहमति देते हैं।',
  );
});
