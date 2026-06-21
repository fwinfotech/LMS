import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from '../src/app.module.js';

describe('AppModule bootstrap (smoke)', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    await app.listen(0);
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves GET /health', async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);

    const body = (await response.json()) as { status: string; time: string };
    expect(body.status).toBe('ok');
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
  });

  it('echoes an incoming x-correlation-id header', async () => {
    const response = await fetch(`${baseUrl}/health`, {
      headers: { 'x-correlation-id': 'test-correlation-id' },
    });
    expect(response.headers.get('x-correlation-id')).toBe(
      'test-correlation-id',
    );
  });

  it('generates a correlation id when none is provided', async () => {
    const response = await fetch(`${baseUrl}/health`);
    const header = response.headers.get('x-correlation-id');
    expect(header).toBeTruthy();
    expect(header).toMatch(/^[0-9a-f-]{36}$/);
  });
});
