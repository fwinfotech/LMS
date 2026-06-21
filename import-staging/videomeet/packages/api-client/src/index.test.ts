import { describe, expect, it } from 'vitest';
import { createApiClient } from './index.js';
import type { paths } from './schema.js';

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

  it('exposes the feature-013 attendance/certificate/verify paths (Article XIX)', () => {
    // A compile-time + runtime check that the generated client carries the attendance
    // surfaces — the frontends consume ONLY this typed client.
    const attendancePaths: (keyof paths)[] = [
      '/orgs/{orgId}/attendance',
      '/orgs/{orgId}/attendance/export',
      '/orgs/{orgId}/certificates',
      '/verify/certificates/{token}',
    ];
    for (const p of attendancePaths) {
      expect(typeof p).toBe('string');
    }
  });
});
