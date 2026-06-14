import { describe, expect, it } from 'vitest';

import {
  notDeleted,
  softDeletePatch,
  tenantScope,
  tenantScopeWithDeleted,
} from './base-repository';

const ctx = { tenantId: 't-1' };

describe('base-repository where-builders', () => {
  it('tenantScope filters by tenant and excludes soft-deleted', () => {
    expect(tenantScope(ctx, { status: 'active' })).toEqual({
      status: 'active',
      tenantId: 't-1',
      deletedAt: null,
    });
  });

  it('notDeleted excludes soft-deleted without a tenant', () => {
    expect(notDeleted({ slug: 'x' })).toEqual({ slug: 'x', deletedAt: null });
  });

  it('tenantScopeWithDeleted is the explicit include-deleted escape hatch', () => {
    expect(tenantScopeWithDeleted(ctx)).toEqual({ tenantId: 't-1' });
    expect(tenantScopeWithDeleted(ctx)).not.toHaveProperty('deletedAt');
  });

  it('softDeletePatch sets deletedAt', () => {
    const now = new Date('2026-06-14T00:00:00.000Z');
    expect(softDeletePatch(now)).toEqual({ deletedAt: now });
  });
});
