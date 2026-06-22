import { describe, expect, it } from 'vitest';

import { FetchTransport } from './transport';

function fakeResponse(status: number, bodyText: string, headerPairs: Array<[string, string]> = []): Response {
  return {
    status,
    headers: { forEach: (cb: (v: string, k: string) => void) => headerPairs.forEach(([k, v]) => cb(v, k)) },
    text: () => Promise.resolve(bodyText),
  } as unknown as Response;
}

describe('FetchTransport', () => {
  it('REGRESSION: calls fetch bound to globalThis, never the transport instance (browser "Illegal invocation")', async () => {
    let thisWasGlobal = false;
    function spyFetch(this: unknown): Promise<Response> {
      thisWasGlobal = this === globalThis;
      return Promise.resolve(fakeResponse(200, '{"data":{"ok":true},"meta":{}}'));
    }
    const t = new FetchTransport(spyFetch);
    const res = await t.send({ method: 'GET', url: 'http://x/v1/health', headers: {} });
    expect(res.status).toBe(200);
    // Without the fix, `this` is the FetchTransport instance → false → real browser throws.
    expect(thisWasGlobal).toBe(true);
  });

  it('parses the JSON body and lowercases response headers', async () => {
    const t = new FetchTransport(() => Promise.resolve(fakeResponse(201, '{"data":{"id":"n1"},"meta":{}}', [['Idempotent-Replay', 'true']])));
    const res = await t.send({ method: 'POST', url: 'http://x/v1/nodes', headers: {}, body: '{}' });
    expect(res.body).toEqual({ data: { id: 'n1' }, meta: {} });
    expect(res.headers['idempotent-replay']).toBe('true');
  });

  it('returns null body for an empty response', async () => {
    const t = new FetchTransport(() => Promise.resolve(fakeResponse(204, '')));
    const res = await t.send({ method: 'DELETE', url: 'http://x/v1/nodes/n1', headers: {} });
    expect(res.body).toBeNull();
  });
});
