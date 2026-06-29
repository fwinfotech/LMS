import { describe, expect, it } from 'vitest';

import { Prisma } from './generated/client';
import { TENANT_OWNED_MODELS } from './tenant';
import { LMS_TENANT_MODELS, ORG_TENANT_EXCLUDED } from './tenant-manifest';

/**
 * INV(099) — fail-closed tenant-isolation manifest (review H1/H2). Walks the live Prisma schema and
 * refuses to pass if any tenant-column-bearing model is unclassified:
 *
 *  - every `organizationId` model must be force-scoped (TENANT_OWNED_MODELS) or explicitly excluded with a
 *    reason (ORG_TENANT_EXCLUDED) — a FORGOTTEN org model previously slipped through createTenantClient
 *    UNSCOPED (H2; this is how `ErasureExecution` went unclassified);
 *  - every `tenantId` model must be registered in LMS_TENANT_MODELS — the guardrail standing in for the
 *    not-yet-built LMS force-scoping client (H1).
 *
 * A new tenant-column model fails this test until a human classifies it.
 */
const models = Prisma.dmmf.datamodel.models;
const orgModels = models
  .filter((m) => m.fields.some((f) => f.name === 'organizationId'))
  .map((m) => m.name);
const tenantModels = models
  .filter((m) => m.fields.some((f) => f.name === 'tenantId'))
  .map((m) => m.name);

describe('INV(099): every tenant-column-bearing model is classified', () => {
  it('discovers the tenant-column surface', () => {
    expect(orgModels.length).toBeGreaterThan(100);
    expect(tenantModels.length).toBeGreaterThan(100);
  });

  it('every organizationId model is tenant-owned OR explicitly excluded with a reason (H2)', () => {
    const unclassified = orgModels.filter(
      (n) => !TENANT_OWNED_MODELS.has(n) && !ORG_TENANT_EXCLUDED.has(n),
    );
    expect(
      unclassified,
      'organizationId models neither in TENANT_OWNED_MODELS nor ORG_TENANT_EXCLUDED — classify each (force-scoped, or excluded with a reason) so it cannot leak cross-org silently',
    ).toEqual([]);
  });

  it('every ORG_TENANT_EXCLUDED entry is a real organizationId model and is not double-classified', () => {
    for (const name of ORG_TENANT_EXCLUDED.keys()) {
      expect(orgModels, `${name} is excluded but has no organizationId column`).toContain(name);
      expect(
        TENANT_OWNED_MODELS.has(name),
        `${name} is in BOTH TENANT_OWNED_MODELS and ORG_TENANT_EXCLUDED`,
      ).toBe(false);
    }
  });

  it('LMS_TENANT_MODELS is exactly the set of tenantId models in the schema (H1 guardrail)', () => {
    const missing = tenantModels.filter((n) => !LMS_TENANT_MODELS.has(n));
    const stale = [...LMS_TENANT_MODELS].filter((n) => !tenantModels.includes(n));
    expect(
      missing,
      'tenantId models missing from LMS_TENANT_MODELS — register each and ensure its repository scopes by tenantId',
    ).toEqual([]);
    expect(
      stale,
      'LMS_TENANT_MODELS entries that no longer have a tenantId column — remove them',
    ).toEqual([]);
  });
});
