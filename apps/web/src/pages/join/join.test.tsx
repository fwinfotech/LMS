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

const guest = {
  id: 'e1f054a0-0000-4000-8000-0000000000aa',
  displayName: 'Asha',
  meetingRef: 'meeting-1',
  organizationId: 'c1d054a0-0000-4000-8000-00000000000b',
  kind: 'guest' as const,
};

it('joins with a display name only and announces success (US3-AS1/AS2)', async () => {
  let requestedBody: unknown = null;
  server.use(
    http.post('/guest/identify', async ({ request, response }) => {
      requestedBody = await request.json();
      return response(201).json({ guest, guestToken: 'guest-jwt-1' });
    }),
  );

  renderPage(<JoinPage />, ROUTE);

  const nameInput = screen.getByLabelText('Your display name');
  fireEvent.change(nameInput, { target: { value: 'Asha' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join meeting' }));

  expect(await screen.findByRole('status')).toHaveTextContent(
    'You are in the meeting as Asha.',
  );
  expect(requestedBody).toEqual({
    joinToken: 'join-token-1',
    displayName: 'Asha',
  });
  expect(window.sessionStorage.getItem('videomeet.guest-token')).toBe(
    'guest-jwt-1',
  );
});

it('resumes the SAME identity from a stored guest token (US3-AS3)', async () => {
  window.sessionStorage.setItem('videomeet.guest-token', 'guest-jwt-1');
  let identifyCalled = false;
  server.use(
    http.post('/guest/resume', ({ response }) =>
      response(200).json({ guest, guestToken: 'guest-jwt-2' }),
    ),
    http.post('/guest/identify', ({ response }) => {
      identifyCalled = true;
      return response(201).json({ guest, guestToken: 'x' });
    }),
  );

  renderPage(<JoinPage />, ROUTE);

  expect(await screen.findByRole('status')).toHaveTextContent(
    'You are in the meeting as Asha.',
  );
  expect(identifyCalled).toBe(false);
});

it('renders the expired refusal with no form left (US3-AS4)', async () => {
  server.use(
    http.post('/guest/identify', ({ response }) =>
      response.untyped(apiError(403, 'GUEST_AUTHORIZATION_EXPIRED')),
    ),
  );

  renderPage(<JoinPage />, ROUTE);
  fireEvent.change(screen.getByLabelText('Your display name'), {
    target: { value: 'Asha' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Join meeting' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This join link has expired.',
  );
  expect(screen.queryByLabelText('Your display name')).not.toBeInTheDocument();
});

it('renders the revoked refusal (US3-AS4)', async () => {
  server.use(
    http.post('/guest/identify', ({ response }) =>
      response.untyped(apiError(403, 'GUEST_AUTHORIZATION_REVOKED')),
    ),
  );

  renderPage(<JoinPage />, ROUTE);
  fireEvent.change(screen.getByLabelText('Your display name'), {
    target: { value: 'Asha' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Join meeting' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This join link was revoked.',
  );
});

it('is keyboard-completable: a labelled input and form submit suffice', async () => {
  server.use(
    http.post('/guest/identify', ({ response }) =>
      response(201).json({ guest, guestToken: 'guest-jwt-1' }),
    ),
  );

  renderPage(<JoinPage />, ROUTE);

  // Label is programmatically associated (getByLabelText resolves it).
  const nameInput = screen.getByLabelText('Your display name');
  fireEvent.change(nameInput, { target: { value: 'Asha' } });
  // Keyboard path: submitting the form directly (Enter key semantics).
  const form = nameInput.closest('form');
  expect(form).not.toBeNull();
  if (form !== null) fireEvent.submit(form);

  expect(await screen.findByRole('status')).toHaveTextContent(
    'You are in the meeting as Asha.',
  );
});

it('requires a display name before any request (client-side)', async () => {
  renderPage(<JoinPage />, ROUTE);
  fireEvent.click(screen.getByRole('button', { name: 'Join meeting' }));

  expect(await screen.findByText('Enter a name')).toBeInTheDocument();
});
