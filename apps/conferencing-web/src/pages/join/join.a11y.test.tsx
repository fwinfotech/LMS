import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, it } from 'vitest';

import { expectNoA11yViolations } from '../../test/a11y';
import { http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { JoinPage } from './index';

/**
 * 041 (US1, FR-002 / SC-001) — the accessibility gate for the participant join
 * surface. Reuses the existing renderPage + the default openapi-msw branding
 * handler (Article XX — no new mock layer). We assert ZERO WCAG 2.2 AA
 * structural violations on the two participant-facing states a person actually
 * lands on: the OPEN join form (labelled display-name input) and the ENDED
 * refusal (an announced alert, no form). The gate is proven non-vacuous in the
 * red-fixture evidence recorded in the 041 implementation report (stripping the
 * input label made axe throw `label`); it ships green.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  window.sessionStorage.clear();
});
afterAll(() => server.close());

const ROUTE = { route: '/join/join-token-1', path: '/join/:joinToken' };

const publicMeeting = {
  id: 'd1e054a0-0000-4000-8000-000000000010',
  title: 'Therapy session',
  timezone: 'Asia/Kolkata',
  durationMinutes: 30,
  occurrenceId: null,
};

function resolveAs(
  role: 'HOST' | 'PARTICIPANT',
  joinState: 'OPEN' | 'NOT_YET_STARTED' | 'ENDED' | 'CANCELLED',
) {
  return http.post('/join/resolve', ({ response }) =>
    response(200).json({
      meeting: publicMeeting,
      role,
      joinState,
      startsAt: '2026-06-20T10:30:00.000Z',
      timezone: 'Asia/Kolkata',
    }),
  );
}

it('the OPEN participant join form has no WCAG 2.2 AA structural violations', async () => {
  server.use(resolveAs('PARTICIPANT', 'OPEN'));
  const { container } = renderPage(<JoinPage />, ROUTE);
  // Await the settled form before scanning so axe sees the resolved surface.
  await screen.findByLabelText('Your display name');
  await expectNoA11yViolations(container);
});

it('the ENDED refusal state has no WCAG 2.2 AA structural violations', async () => {
  server.use(resolveAs('PARTICIPANT', 'ENDED'));
  const { container } = renderPage(<JoinPage />, ROUTE);
  await screen.findByRole('alert');
  await expectNoA11yViolations(container);
});
