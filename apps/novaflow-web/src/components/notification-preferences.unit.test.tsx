// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { NotificationPreferences } from './notification-preferences';

const prefs = (over: Record<string, unknown> = {}): HttpResponseLike['body'] => ({
  quietStartHour: null,
  quietEndHour: null,
  digestHour: 8,
  urgentBypass: true,
  categoryChannels: {},
  ...over,
});

const mount = (handler: (m: string, p: string, b: unknown) => HttpResponseLike) =>
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <NotificationPreferences />
    </RuntimeProvider>,
  );

describe('NotificationPreferences (T044)', () => {
  it('renders the current preferences', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (path === '/v1/notifications/preferences') return data(200, prefs());
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect((screen.getByLabelText('digestHour') as HTMLInputElement).value).toBe('8'));
    expect((screen.getByLabelText('urgentBypass') as HTMLInputElement).checked).toBe(true);
  });

  it('PATCHes the preferences on save', async () => {
    const seen: { method: string; path: string; body: unknown }[] = [];
    const handler = (method: string, path: string, body: unknown): HttpResponseLike => {
      seen.push({ method, path, body });
      if (method === 'GET' && path === '/v1/notifications/preferences') return data(200, prefs());
      if (method === 'PATCH' && path === '/v1/notifications/preferences') return data(200, prefs({ quietStartHour: 22 }));
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByLabelText('quietStartHour')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('quietStartHour'), { target: { value: '22' } });
    fireEvent.click(screen.getByText('Save preferences'));
    await waitFor(() => expect(seen.some((s) => s.method === 'PATCH')).toBe(true));
    const patch = seen.find((s) => s.method === 'PATCH')!;
    expect((patch.body as { quietStartHour: number }).quietStartHour).toBe(22);
  });

  it('shows a validation error BANNER (never a blank screen) when the server rejects bad input', async () => {
    const handler = (method: string, path: string): HttpResponseLike => {
      if (method === 'GET' && path === '/v1/notifications/preferences') return data(200, prefs());
      if (method === 'PATCH') return apiErr(422, 'VALIDATION_FAILED', 'quietStartHour must be an integer hour 0..23');
      return apiErr(404, 'NOT_FOUND', 'no route');
    };
    mount(handler);
    await waitFor(() => expect(screen.getByText('Save preferences')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('quietStartHour'), { target: { value: '25' } });
    fireEvent.click(screen.getByText('Save preferences'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/VALIDATION_FAILED/));
  });
});
