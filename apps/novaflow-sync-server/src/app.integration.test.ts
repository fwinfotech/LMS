import { NotFoundError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe('sync-server app', () => {
  it('health returns the data envelope', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { status: 'ok' }, meta: {} });
    await app.close();
  });

  it('unknown route returns the 404 error envelope', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    await app.close();
  });

  it('maps a thrown DomainError to its status + envelope', async () => {
    const app = buildApp();
    app.get('/boom', async () => {
      throw new NotFoundError('gone', { id: 'x' });
    });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(404);
    // meta now carries the correlation requestId (043, FR-004); the error body is unchanged.
    expect(res.json().error).toEqual({ code: 'NOT_FOUND', message: 'gone', details: { id: 'x' } });
    expect(res.json().meta).toMatchObject({ requestId: expect.any(String) });
    await app.close();
  });
});
