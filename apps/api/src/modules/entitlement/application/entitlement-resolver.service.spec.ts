import type { Clock } from '@repo/shared-kernel';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../../config/app-config.service';
import type { EntitlementRecord } from '../domain/entitlement.rules';
import type { CourseProductLookup, EntitlementRepository } from '../domain/resolver-ports';
import { EntitlementResolverService } from './entitlement-resolver.service';

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock: Clock = { now: () => NOW };
const config = { entitlementGraceWindowHours: 0 } as unknown as AppConfigService;

const rec = (over: Partial<EntitlementRecord>): EntitlementRecord => ({
  id: 'e1',
  tenantId: 't',
  accountId: 'a',
  courseId: 'c',
  sourceKind: 'purchase',
  sourceRef: 'r',
  state: 'live',
  periodEnd: null,
  ...over,
});

const build = (opts: {
  paid: boolean;
  records?: EntitlementRecord[];
}): { svc: EntitlementResolverService; liveFor: ReturnType<typeof vi.fn> } => {
  const products: CourseProductLookup = { hasPaidOffering: async () => opts.paid };
  const liveFor = vi.fn(async () => opts.records ?? []);
  const entitlements = { liveFor } as unknown as EntitlementRepository;
  return { svc: new EntitlementResolverService(entitlements, products, clock, config), liveFor };
};

describe('EntitlementResolverService.isAllowed (039)', () => {
  it('FREE-NEVER-CONSTRAINED: a free course allows without consulting entitlements', async () => {
    const { svc, liveFor } = build({ paid: false });
    expect(await svc.isAllowed('t', 'a', 'c')).toBe(true);
    expect(liveFor).not.toHaveBeenCalled();
  });

  it('a paid course with a live source allows', async () => {
    const { svc } = build({ paid: true, records: [rec({ sourceKind: 'seat' })] });
    expect(await svc.isAllowed('t', 'a', 'c')).toBe(true);
  });

  it('REVOKED-NEVER-GRANTS: a paid course with only revoked sources denies', async () => {
    const { svc } = build({ paid: true, records: [rec({ state: 'revoked' })] });
    expect(await svc.isAllowed('t', 'a', 'c')).toBe(false);
  });

  it('a paid course with no entitlements denies', async () => {
    const { svc } = build({ paid: true, records: [] });
    expect(await svc.isAllowed('t', 'a', 'c')).toBe(false);
  });
});
