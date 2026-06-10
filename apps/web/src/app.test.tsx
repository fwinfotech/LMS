import { render, screen } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { App } from './app';

const server = setupServer(
  http.get('http://localhost:3000/health', () =>
    HttpResponse.json({ status: 'ok', time: '2026-01-01T00:00:00.000Z' }),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it('renders the app shell and reports API health', async () => {
  render(<App />);

  expect(
    screen.getByRole('heading', { name: 'VideoMeet' }),
  ).toBeInTheDocument();
  expect(
    screen.getByText('Secure video meetings for your organisation'),
  ).toBeInTheDocument();

  expect(await screen.findByText(/API healthy/)).toBeInTheDocument();
});
