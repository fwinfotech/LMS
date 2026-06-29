import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bridgeSignIn, setConferencingApiBaseUrl } from './foldin';
import { clearSession, getSession } from './hooks/use-auth';

/**
 * Review H4 — the folded conferencing bridge must (a) talk to the UNIFIED host base the shell injects
 * (<host>/v1/conferencing), not conferencing-web's standalone localhost default, and (b) distinguish a
 * genuine "no linked account" (404) from a transport/server error (a misconfiguration), so a broken base
 * URL surfaces loudly instead of silently rendering signed-out. This exercises the REAL bridgeSignIn (the
 * gate's other bridge test mocks it).
 */
const account = { id: 'acc-1', email: 'u@example.com' };

const respond = (status: number, body?: unknown): typeof fetch =>
  vi.fn(
    async () => new Response(body === undefined ? null : JSON.stringify(body), { status }),
  ) as unknown as typeof fetch;

describe('conferencing fold bridge — runtime base + unlinked vs error (H4)', () => {
  beforeEach(() => {
    clearSession();
    setConferencingApiBaseUrl('https://host.test/v1/conferencing');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('hits <host>/v1/conferencing/me with the injected base and hydrates the session', async () => {
    const f = respond(200, { data: { account } });
    vi.stubGlobal('fetch', f);
    expect(await bridgeSignIn('lms-token')).toBe(true);
    expect(getSession()?.account).toEqual(account);
    expect(f).toHaveBeenCalledWith('https://host.test/v1/conferencing/me', expect.anything());
  });

  it('treats 404 as "unlinked" — returns false quietly with no error logged', async () => {
    vi.stubGlobal('fetch', respond(404));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await bridgeSignIn('t')).toBe(false);
    expect(getSession()).toBeNull();
    expect(err).not.toHaveBeenCalled();
  });

  it('surfaces a non-404 server error loudly (logged) instead of silently signing out', async () => {
    vi.stubGlobal('fetch', respond(500));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await bridgeSignIn('t')).toBe(false);
    expect(err).toHaveBeenCalled();
  });

  it('surfaces a transport failure loudly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await bridgeSignIn('t')).toBe(false);
    expect(err).toHaveBeenCalled();
  });
});
