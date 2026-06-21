import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getBranding, previewBranding, putBranding } from './branding-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

/**
 * T032 [US2] — the preview route reports adjustments + safe:true for a clampable palette
 * and safe:false for an unrecoverable one (never throws); PUT with the unrecoverable
 * palette → 422 BRANDING_PALETTE_UNSAFE (nothing saved); PUT with a clampable palette
 * stores the brand intent + returns the AA appliedTheme + a branding.palette.clamped
 * audit row (US2-AS2/AS3, FR-005/FR-006).
 */
describe('US2 — theme engine guarantees AA contrast regardless of palette', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });
  afterAll(async () => {
    await h.close();
  });

  it('preview reports zero adjustments + safe:true for an AA palette (US2-AS1)', async () => {
    const res = await previewBranding(h, org.orgId, org.owner.accessToken, {
      palette: { primary: '#1f5fbf', surface: '#ffffff' },
    });
    expect(res.status).toBe(201);
    expect(res.body['safe']).toBe(true);
    const applied = res.body['appliedTheme'] as { adjustments: unknown[] };
    expect(applied.adjustments).toHaveLength(0);
  });

  it('preview reports adjustments + safe:true for a clampable palette (US2-AS2)', async () => {
    const res = await previewBranding(h, org.orgId, org.owner.accessToken, {
      palette: { primary: '#9fd0ff', surface: '#ffffff' },
    });
    expect(res.status).toBe(201);
    expect(res.body['safe']).toBe(true);
    const applied = res.body['appliedTheme'] as {
      adjustments: { token: string; from: string; to: string }[];
    };
    expect(applied.adjustments.length).toBeGreaterThan(0);
    expect(applied.adjustments.some((a) => a.token === 'primary')).toBe(true);
  });

  it('preview reports safe:false for an unrecoverable palette (never throws)', async () => {
    const res = await previewBranding(h, org.orgId, org.owner.accessToken, {
      palette: { primary: '#808080', surface: '#777777' },
    });
    expect(res.status).toBe(201);
    expect(res.body['safe']).toBe(false);
    expect(res.body['unsafeToken']).toBeTruthy();
  });

  it('PUT with an unrecoverable palette → 422 BRANDING_PALETTE_UNSAFE (nothing saved)', async () => {
    const res = await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: { primary: '#808080', surface: '#777777' },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('BRANDING_PALETTE_UNSAFE');
    // Nothing persisted — the org is still on the safe default.
    const get = await getBranding(h, org.orgId, org.owner.accessToken);
    expect(get.body['source']).toBe('DEFAULT');
  });

  it('PUT with a clampable palette stores intent + returns AA tokens + a clamp audit row', async () => {
    const res = await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: { primary: '#9fd0ff', surface: '#ffffff' },
    });
    expect(res.status).toBe(200);
    // The brand intent is stored as-chosen.
    expect((res.body['palette'] as Record<string, string>)['primary']).toBe('#9fd0ff');
    // The applied tokens are clamped to AA (the primary differs from the intent).
    const applied = res.body['appliedTheme'] as {
      tokens: Record<string, string>;
      adjustments: unknown[];
    };
    expect(applied.tokens['primary']).not.toBe('#9fd0ff');
    expect(applied.adjustments.length).toBeGreaterThan(0);

    const clamped = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'branding.palette.clamped',
    });
    expect(clamped.length).toBeGreaterThanOrEqual(1);
  });

  it('adopting a starter theme seeds an AA palette with zero adjustments + audits adoption', async () => {
    const fresh = await createOrgWithOwner(h);
    const res = await putBranding(h, fresh.orgId, fresh.owner.accessToken, {
      starterTheme: 'CLINIC',
    });
    expect(res.status).toBe(200);
    const applied = res.body['appliedTheme'] as { adjustments: unknown[] };
    expect(applied.adjustments).toHaveLength(0);
    const adopted = await findAuditEvents(h, {
      organizationId: fresh.orgId,
      action: 'branding.starter_theme.adopted',
    });
    expect(adopted.length).toBeGreaterThanOrEqual(1);
  });
});
