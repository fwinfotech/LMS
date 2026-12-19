import { describe, expect, it } from 'vitest';

import { Prisma } from './generated/client';
import { LMS_TENANT_MODELS } from './tenant-manifest';

/**
 * INV(099) — fail-closed tenant-isolation manifest (review H1). Walks the live Prisma schema and
 * refuses to pass if any tenant-column-bearing model is unclassified:
 *
 *  - every `tenantId` model must be registered in LMS_TENANT_MODELS — the guardrail standing in for the
 *    not-yet-built LMS force-scoping client (H1);
 *  - no model may carry an `organizationId` tenant column: the LMS tenant key is `tenantId`, so a model
 *    keyed by `organizationId` would bypass the manifest above entirely.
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
    expect(tenantModels.length).toBeGreaterThan(100);
  });

  it('no model is keyed by an organizationId tenant column (the LMS tenant key is tenantId)', () => {
    expect(
      orgModels,
      'organizationId-keyed models are not covered by LMS_TENANT_MODELS — key them by tenantId instead',
    ).toEqual([]);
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
