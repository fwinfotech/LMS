import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { apiError, http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { JoinPage } from './index';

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

const guest = {
  id: 'e1f054a0-0000-4000-8000-0000000000aa',
  displayName: 'Asha',
  meetingRef: 'd1e054a0-0000-4000-8000-000000000010',
  organizationId: 'c1d054a0-0000-4000-8000-00000000000b',
  kind: 'guest' as const,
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

it('participant joins with a display name only when OPEN (US3-AS1)', async () => {
  let body: unknown = null;
  server.use(
    resolveAs('PARTICIPANT', 'OPEN'),
    http.post('/join/participant', async ({ request, response }) => {
      body = await request.json();
      return response(201).json({
        guest,
        guestToken: 'guest-jwt-1',
        meeting: publicMeeting,
      });
    }),
  );

  renderPage(<JoinPage />, ROUTE);

  const nameInput = await screen.findByLabelText('Your display name');
  fireEvent.change(nameInput, { target: { value: 'Asha' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join meeting' }));

  expect(
    await screen.findByText('You are in the meeting as Asha.'),
  ).toBeInTheDocument();
  expect(body).toEqual({ token: 'join-token-1', displayName: 'Asha' });
  expect(window.sessionStorage.getItem('videomeet.guest-token')).toBe(
    'guest-jwt-1',
  );
});

it('shows a not-yet-started state with the local start time (US2-AS3)', async () => {
  server.use(resolveAs('PARTICIPANT', 'NOT_YET_STARTED'));

  renderPage(<JoinPage />, ROUTE);

  expect(
    await screen.findByText(/This meeting has not started yet\./),
  ).toBeInTheDocument();
  // No display-name form before the window opens.
  expect(screen.queryByLabelText('Your display name')).not.toBeInTheDocument();
});

it('shows an ended state and no join form (US2-AS6)', async () => {
  server.use(resolveAs('PARTICIPANT', 'ENDED'));

  renderPage(<JoinPage />, ROUTE);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This meeting has already ended.',
  );
  expect(screen.queryByLabelText('Your display name')).not.toBeInTheDocument();
});

it('shows a cancelled state (US4-AS2)', async () => {
  server.use(resolveAs('PARTICIPANT', 'CANCELLED'));

  renderPage(<JoinPage />, ROUTE);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This meeting was cancelled.',
  );
});

it('refuses an expired link with no identity created (US3-AS5)', async () => {
  server.use(
    http.post('/join/resolve', ({ response }) =>
      response.untyped(apiError(403, 'JOIN_LINK_EXPIRED')),
    ),
  );

  renderPage(<JoinPage />, ROUTE);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This join link has expired.',
  );
  expect(screen.queryByLabelText('Your display name')).not.toBeInTheDocument();
  expect(window.sessionStorage.getItem('videomeet.guest-token')).toBeNull();
});

it('refuses a scope-mismatched link (US3-AS4)', async () => {
  server.use(
    http.post('/join/resolve', ({ response }) =>
      response.untyped(apiError(403, 'LINK_SCOPE_MISMATCH')),
    ),
  );

  renderPage(<JoinPage />, ROUTE);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This link is for a different meeting.',
  );
});

it('host link continues to a host-scoped session (US3-AS3)', async () => {
  server.use(
    resolveAs('HOST', 'OPEN'),
    http.post('/join/host', ({ response }) =>
      response(200).json({
        role: 'HOST',
        meeting: publicMeeting,
        hostToken: 'host-jwt-1',
      }),
    ),
  );

  renderPage(<JoinPage />, ROUTE);

  fireEvent.click(
    await screen.findByRole('button', { name: 'Continue as practitioner' }),
  );

  expect(
    await screen.findByText('You are ready to host this session.'),
  ).toBeInTheDocument();
});

it('requires a display name before any request (client-side)', async () => {
  server.use(resolveAs('PARTICIPANT', 'OPEN'));

  renderPage(<JoinPage />, ROUTE);

  fireEvent.click(await screen.findByRole('button', { name: 'Join meeting' }));

  expect(await screen.findByText('Enter a name')).toBeInTheDocument();
});
