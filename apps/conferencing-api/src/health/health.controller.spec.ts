import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();

    controller = moduleRef.get(HealthController);
  });

  it('reports ok with the current server time', () => {
    const before = Date.now();
    const result = controller.getHealth();
    const after = Date.now();

    expect(result.status).toBe('ok');

    const reported = Date.parse(result.time);
    expect(Number.isNaN(reported)).toBe(false);
    expect(reported).toBeGreaterThanOrEqual(before - 1);
    expect(reported).toBeLessThanOrEqual(after + 1);
  });
});
