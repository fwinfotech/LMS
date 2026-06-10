import { describe, expect, it } from 'vitest';
import { createApiClient } from './index.js';

describe('createApiClient', () => {
  it('builds a typed request URL without touching the network', async () => {
    const seenUrls: string[] = [];

    const client = createApiClient('https://api.example.test', {
      fetch: (request: Request) => {
        seenUrls.push(request.url);
        return Promise.resolve(
          new Response(
            JSON.stringify({ status: 'ok', time: '2026-01-01T00:00:00.000Z' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      },
    });

    const { data, error, response } = await client.GET('/health');

    expect(seenUrls).toEqual(['https://api.example.test/health']);
    expect(response.status).toBe(200);
    expect(error).toBeUndefined();
    expect(data?.status).toBe('ok');
    expect(data?.time).toBe('2026-01-01T00:00:00.000Z');
  });
});
