import type { components } from '@repo/conferencing-api-client';
import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, it } from 'vitest';

import i18n from '../../i18n';
import { expectNoA11yViolations } from '../../test/a11y';
import { http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { ConsentDialog } from './consent-dialog';

/**
 * 041 (US1, FR-002 / SC-001) — the accessibility gate for the pre-join consent
 * dialog (role=dialog + aria-modal, non-dismissable). Reuses the existing
 * consent-dialog.test.tsx MSW item()/required handler (Article XX). Zero WCAG
 * 2.2 AA structural violations on the modal as rendered. The gate is proven
 * non-vacuous in the 041 red-fixture evidence; it ships green.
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

function item(): components['schemas']['RequiredConsentItemDto'] {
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
  };
}

function requiredHandler() {
  return http.get('/session/{meetingId}/consent/required', ({ response }) =>
    response(200).json({ meetingId: MEETING_ID, items: [item()], allSatisfied: false }),
  );
}

it('the consent dialog has no WCAG 2.2 AA structural violations', async () => {
  server.use(requiredHandler());
  const { container } = renderPage(
    <ConsentDialog meetingId={MEETING_ID} sessionToken={TOKEN} onAllSatisfied={() => {}} />,
  );
  // Await the settled modal before scanning.
  await screen.findByTestId('consent-dialog');
  await expectNoA11yViolations(container);
});
