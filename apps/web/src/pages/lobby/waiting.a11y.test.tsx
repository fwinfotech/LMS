import { screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, it, vi } from 'vitest';
import { http, server, testArrivalSelf } from '../../test/msw';
import { renderPage } from '../../test/render';
import {
  clearStoredGuestToken,
  storeGuestToken,
} from '../../hooks/use-guest';
import { expectNoA11yViolations } from '../../test/a11y';
import { WaitingPage } from './waiting';

/**
 * 041 (US1, FR-002 / SC-001) — the accessibility gate for the participant
 * waiting surface. Reuses the existing lobby MSW (begin `/lobby/arrivals` +
 * own-poll `/lobby/arrivals/me`) and the testArrivalSelf factory (Article XX).
 * Zero WCAG 2.2 AA structural violations on both the WAITING (polite live
 * region + leave button) and ADMITTED states. The gate is proven non-vacuous in
 * the 041 red-fixture evidence; it ships green.
 */

vi.mock('socket.io-client', () => ({
  io: () => ({
    on: () => undefined,
    emit: () => undefined,
    removeAllListeners: () => undefined,
    disconnect: () => undefined,
  }),
}));

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearStoredGuestToken();
});
afterAll(() => server.close());

it('the WAITING state has no WCAG 2.2 AA structural violations', async () => {
  storeGuestToken('guest-token');
  server.use(
    http.post('/lobby/arrivals', ({ response }) =>
      response(201).json({ arrival: testArrivalSelf({ state: 'WAITING', positionInQueue: 2 }) }),
    ),
    http.get('/lobby/arrivals/me', ({ response }) =>
      response(200).json({ arrival: testArrivalSelf({ state: 'WAITING', positionInQueue: 2 }) }),
    ),
  );

  const { container } = renderPage(<WaitingPage />, { route: '/lobby/waiting' });
  await screen.findByText('You are number 2 in line. Please wait to be admitted.');
  await expectNoA11yViolations(container);
});

it('the ADMITTED state has no WCAG 2.2 AA structural violations', async () => {
  storeGuestToken('guest-token');
  server.use(
    http.post('/lobby/arrivals', ({ response }) =>
      response(201).json({ arrival: testArrivalSelf({ state: 'WAITING', positionInQueue: 1 }) }),
    ),
    http.get('/lobby/arrivals/me', ({ response }) =>
      response(200).json({
        arrival: testArrivalSelf({ state: 'ADMITTED', positionInQueue: null }),
      }),
    ),
  );

  const { container } = renderPage(<WaitingPage />, { route: '/lobby/waiting' });
  await screen.findByText('You have been admitted. Connecting you now…');
  await expectNoA11yViolations(container);
});
