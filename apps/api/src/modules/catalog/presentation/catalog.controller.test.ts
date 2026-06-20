import { ValidationPipe } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import type { CatalogService } from '../application/catalog.service';
import { CatalogController, CatalogQueryDto, SuggestQueryDto } from './catalog.controller';

const actor: Principal = { accountId: 'a', tenantId: 't', role: 'learner' };

// Mirror the global pipe (common.module.ts): whitelist + forbidNonWhitelisted + transform.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (dto: typeof CatalogQueryDto | typeof SuggestQueryDto, value: unknown) =>
  pipe.transform(value, { type: 'query', metatype: dto });

describe('047 CatalogController DTO validation (contract)', () => {
  it('accepts the extended courses query (filters + facets) and coerces types', async () => {
    const out = (await validate(CatalogQueryDto, {
      q: 'react',
      level: 'beginner',
      language: 'en',
      priceBand: 'Free',
      category: 'web',
      facets: 'true',
      page: '2',
      limit: '10',
    })) as CatalogQueryDto;
    expect(out.facets).toBe(true);
    expect(out.page).toBe(2);
    expect(out.limit).toBe(10);
  });

  it('rejects an over-long q (422)', async () => {
    await expect(validate(CatalogQueryDto, { q: 'x'.repeat(101) })).rejects.toBeDefined();
  });

  it('rejects unknown query params (forbidNonWhitelisted → 422)', async () => {
    await expect(validate(CatalogQueryDto, { evil: 'drop' })).rejects.toBeDefined();
  });

  it('rejects limit above 100 (422)', async () => {
    await expect(validate(CatalogQueryDto, { limit: '500' })).rejects.toBeDefined();
  });

  it('suggest requires q and rejects an over-long q (422)', async () => {
    await expect(validate(SuggestQueryDto, {})).rejects.toBeDefined();
    await expect(validate(SuggestQueryDto, { q: 'x'.repeat(101) })).rejects.toBeDefined();
    const ok = (await validate(SuggestQueryDto, { q: 'rea' })) as SuggestQueryDto;
    expect(ok.q).toBe('rea');
  });
});

describe('047 CatalogController — delegates to CatalogService', () => {
  const svc = {
    searchCourses: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
    suggest: vi.fn(async () => ({ suggestions: [] })),
  } as unknown as CatalogService;
  const controller = new CatalogController(svc);

  it('passes filters + facets through to searchCourses', async () => {
    await controller.courses(actor, {
      q: 'react',
      level: 'beginner',
      facets: true,
      page: 1,
      limit: 20,
    });
    expect(svc.searchCourses).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({ q: 'react', facets: true, filters: { level: 'beginner' } }),
    );
  });

  it('omits filters when none are supplied (base 014 shape)', async () => {
    await controller.courses(actor, { page: 1, limit: 20 });
    const arg = (svc.searchCourses as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1];
    expect(arg).not.toHaveProperty('filters');
    expect(arg).not.toHaveProperty('facets');
  });

  it('routes suggest to CatalogService.suggest', async () => {
    await controller.suggest(actor, { q: 'rea' });
    expect(svc.suggest).toHaveBeenCalledWith(actor, 'rea');
  });
});
