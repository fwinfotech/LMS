import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AA_PALETTE,
  getBranding,
  putBranding,
  TINY_PNG_BASE64,
  uploadLogo,
} from './branding-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

/**
 * T018 [US1] — Admin uploads a logo + sets palette, then GET returns the saved logo +
 * palette + the derived appliedTheme; the writes are audited (US1-AS1/SC-006).
 */
describe('US1 — owner applies logo + brand colors (audited)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });
  afterAll(async () => {
    await h.close();
  });

  it('saves palette + logo and GET returns them with the derived AA appliedTheme', async () => {
    const upload = await uploadLogo(h, org.orgId, org.owner.accessToken, {
      bytes: TINY_PNG_BASE64,
      contentType: 'image/png',
    });
    expect(upload.status).toBe(201);
    const assetId = upload.body['assetId'] as string;
    expect(assetId).toBeTruthy();
    expect(upload.body['url']).toBe(`/branding/assets/${assetId}`);

    const put = await putBranding(h, org.orgId, org.owner.accessToken, {
      palette: AA_PALETTE,
      roomNamePattern: '{{orgName}} — {{meetingTitle}}',
    });
    expect(put.status).toBe(200);
    expect(put.body['source']).toBe('ORG');
    const applied = put.body['appliedTheme'] as { tokens: Record<string, string> };
    expect(applied.tokens['primary']).toBe('#1f5fbf');
    expect(applied.tokens['onSurface']).toBeTruthy();

    const get = await getBranding(h, org.orgId, org.owner.accessToken);
    expect(get.status).toBe(200);
    const palette = get.body['palette'] as Record<string, string>;
    expect(palette['primary']).toBe('#1f5fbf');
    expect((get.body['logo'] as { assetId: string }).assetId).toBe(assetId);
    expect(get.body['roomNamePattern']).toBe('{{orgName}} — {{meetingTitle}}');
  });

  it('records branding.settings.updated + branding.logo.uploaded audit rows', async () => {
    const updated = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'branding.settings.updated',
    });
    expect(updated.length).toBeGreaterThanOrEqual(1);
    expect(updated[0]?.actorAccountId).toBe(org.owner.accountId);

    const uploaded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'branding.logo.uploaded',
    });
    expect(uploaded.length).toBeGreaterThanOrEqual(1);
    expect(uploaded[0]?.targetType).toBe('BrandAsset');
  });

  it('rejects an unknown-token room-name pattern with 422 BRANDING_PATTERN_INVALID', async () => {
    const res = await putBranding(h, org.orgId, org.owner.accessToken, {
      roomNamePattern: '{{unknownToken}}',
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('BRANDING_PATTERN_INVALID');
  });

  it('GET on an org with no branding returns the safe default (source DEFAULT)', async () => {
    const other = await createOrgWithOwner(h);
    const get = await getBranding(h, other.orgId, other.owner.accessToken);
    expect(get.status).toBe(200);
    expect(get.body['source']).toBe('DEFAULT');
    expect(get.body['logo']).toBeNull();
    expect(
      (get.body['appliedTheme'] as { tokens: Record<string, string> }).tokens['primary'],
    ).toBeTruthy();
  });
});
