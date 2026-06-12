import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { components } from '@repo/api-client';
import { http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { ConsentWithdraw } from './consent-withdraw';

/**
 * T063 — the in-session consent-withdrawal spec (US4, DPDP). RTL + typed MSW from
 * the OpenAPI contract: an accepted-policy subject sees a withdraw affordance; a
 * confirmation guards it; confirming posts the immutable WITHDRAW and reflects the
 * "consent withdrawn" state; the affordance is absent when nothing is accepted;
 * i18n (en + hi) asserted.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';
const TOKEN = 'guest-session-token';
const POLICY_ID = 'b8d054a0-0000-4000-8000-0000000000bb';

function acceptedItem(
  over: Partial<components['schemas']['RequiredConsentItemDto']> = {},
): components['schemas']['RequiredConsentItemDto'] {
  return {
    policyId: POLICY_ID,
    policyKey: 'therapy.telehealth_consent',
    vertical: 'THERAPY',
    requiredVersionId: 'a7c054a0-0000-4000-8000-0000000000aa',
    version: 2,
    bodyI18nKey: 'consent.therapy.telehealth.body.v2',
    bodyByLocale: null,
    acknowledgmentLabelI18nKey: 'consent.therapy.telehealth.ack',
    standing: 'ACCEPTED',
    ...over,
  };
}

function requiredHandler(
  items: components['schemas']['RequiredConsentItemDto'][],
) {
  return http.get('/session/{meetingId}/consent/required', ({ response }) =>
    response(200).json({ meetingId: MEETING_ID, items, allSatisfied: true }),
  );
}

it('offers a withdraw action and posts an immutable withdrawal, reflecting the state', async () => {
  let withdrew = false;
  server.use(
    requiredHandler([acceptedItem()]),
    http.post('/session/{meetingId}/consent/withdraw', ({ response }) => {
      withdrew = true;
      return response(200).json({
        recordId: 'r2a054a0-0000-4000-8000-0000000000dd',
        decision: 'WITHDRAW',
        policyId: POLICY_ID,
        version: 2,
        subjectKey: 'guest:asha',
        createdAt: '2026-06-20T10:40:00.000Z',
        allSatisfied: false,
      });
    }),
  );

  renderPage(<ConsentWithdraw meetingId={MEETING_ID} sessionToken={TOKEN} />);

  // Start → confirm guard → confirm posts.
  fireEvent.click(
    await screen.findByTestId('consent-withdraw-start-therapy.telehealth_consent'),
  );
  fireEvent.click(
    screen.getByTestId('consent-withdraw-confirm-therapy.telehealth_consent'),
  );

  await waitFor(() => expect(withdrew).toBe(true));
  expect(await screen.findByTestId('consent-withdrawn')).toHaveTextContent(
    'Your consent has been withdrawn',
  );
});

it('renders nothing when the subject has no accepted policy to withdraw', async () => {
  server.use(requiredHandler([acceptedItem({ standing: 'REQUIRED' })]));

  const { container } = renderPage(
    <ConsentWithdraw meetingId={MEETING_ID} sessionToken={TOKEN} />,
  );

  await waitFor(() =>
    expect(
      screen.queryByTestId('consent-withdraw-start-therapy.telehealth_consent'),
    ).toBeNull(),
  );
  expect(container.querySelector('[data-testid="consent-withdraw"]')).toBeNull();
});

it('renders the withdraw action in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  server.use(requiredHandler([acceptedItem()]));

  renderPage(<ConsentWithdraw meetingId={MEETING_ID} sessionToken={TOKEN} />);

  expect(
    await screen.findByTestId('consent-withdraw-start-therapy.telehealth_consent'),
  ).toHaveTextContent('मेरी सहमति वापस लें');
});
