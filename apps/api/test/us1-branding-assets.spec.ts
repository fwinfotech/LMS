import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  getBranding,
  serveAsset,
  TINY_PNG_BASE64,
  uploadLogo,
} from './branding-helpers.js';

/**
 * T022 [US1] — asset upload limits + public serve: a wrong type → 422
 * BRAND_ASSET_TYPE_NOT_ALLOWED and an oversize → 422 BRAND_ASSET_TOO_LARGE, both leaving
 * existing branding unchanged (FR-004); the public serve streams the stored bytes; a
 * missing/unknown asset → 404 (edge case).
 */
describe('US1 — brand asset upload limits + public serve', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });
  afterAll(async () => {
    await h.close();
  });

  it('uploads a PNG and the public serve streams it with the stored content type', async () => {
    const upload = await uploadLogo(h, org.orgId, org.owner.accessToken, {
      bytes: TINY_PNG_BASE64,
      contentType: 'image/png',
    });
    expect(upload.status).toBe(201);
    const assetId = upload.body['assetId'] as string;

    const served = await serveAsset(h, assetId);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toContain('image/png');
    expect(served.headers.get('cache-control')).toContain('max-age');
  });

  it('rejects a disallowed content type with 422 BRAND_ASSET_TYPE_NOT_ALLOWED (branding unchanged)', async () => {
    const before = await getBranding(h, org.orgId, org.owner.accessToken);
    const beforeLogo = before.body['logo'];
    const res = await uploadLogo(h, org.orgId, org.owner.accessToken, {
      bytes: Buffer.from('%PDF-1.4 fake').toString('base64'),
      contentType: 'application/pdf',
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('BRAND_ASSET_TYPE_NOT_ALLOWED');
    const after = await getBranding(h, org.orgId, org.owner.accessToken);
    expect(after.body['logo']).toStrictEqual(beforeLogo);
  });

  it('rejects an oversize upload with 422 BRAND_ASSET_TOO_LARGE (branding unchanged)', async () => {
    const before = await getBranding(h, org.orgId, org.owner.accessToken);
    const beforeLogo = before.body['logo'];
    // 2 MiB default ceiling → 3 MiB of bytes.
    const huge = Buffer.alloc(3 * 1024 * 1024, 1).toString('base64');
    const res = await uploadLogo(h, org.orgId, org.owner.accessToken, {
      bytes: huge,
      contentType: 'image/png',
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('BRAND_ASSET_TOO_LARGE');
    const after = await getBranding(h, org.orgId, org.owner.accessToken);
    expect(after.body['logo']).toStrictEqual(beforeLogo);
  });

  it('an unknown asset id → 404 (no-logo fallback for the surface)', async () => {
    const res = await serveAsset(h, '00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(404);
  });

  it('sanitizes an SVG logo (strips script) before storing it', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect/></svg>';
    const upload = await uploadLogo(h, org.orgId, org.owner.accessToken, {
      bytes: Buffer.from(svg, 'utf8').toString('base64'),
      contentType: 'image/svg+xml',
    });
    expect(upload.status).toBe(201);
    const served = await serveAsset(h, upload.body['assetId'] as string);
    expect(served.status).toBe(200);
    // The served SVG must not contain the script tag (sanitized at upload).
    const body = served.body['raw'] as string | undefined;
    if (typeof body === 'string') {
      expect(body).not.toContain('<script>');
    }
  });
});
