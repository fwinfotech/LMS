import { randomUUID } from 'node:crypto';
import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 017 branding test helpers. REST wrappers for the owned surfaces + small
 * direct-seed helpers (a meeting + a participant join token for the public resolve, a
 * white-label-granting subscription) so the surface/seam/entitlement proofs can stage
 * rows without driving brittle full flows.
 */

// --- REST wrappers (the @OrgScoped admin surfaces) ---------------------------

export async function getBranding(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/admin/branding`, { token });
}

export async function putBranding(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
) {
  return api(h, 'PUT', `/orgs/${orgId}/admin/branding`, { token, body });
}

export async function previewBranding(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
) {
  return api(h, 'POST', `/orgs/${orgId}/admin/branding/preview`, { token, body });
}

export async function uploadLogo(
  h: Harness,
  orgId: string,
  token: string,
  body: { bytes: string; contentType: string },
) {
  return api(h, 'POST', `/orgs/${orgId}/admin/branding/logo`, { token, body });
}

export async function serveAsset(h: Harness, assetId: string) {
  return api(h, 'GET', `/branding/assets/${assetId}`);
}

export async function resolveJoinBranding(h: Harness, token: string) {
  return api(h, 'POST', `/branding/join/resolve`, { body: { token } });
}

// --- direct-seed helpers -----------------------------------------------------

/** A small valid 1x1 PNG (base64) for logo-upload tests. */
export const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Seed a meeting + a signed PARTICIPANT join token for the public resolve path. */
export async function seedMeetingJoinToken(
  h: Harness,
  org: TestOrg,
  title = `Intake ${randomUUID().slice(0, 6)}`,
): Promise<{ meetingId: string; token: string }> {
  const meeting = await h.prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      type: 'SCHEDULED',
      status: 'SCHEDULED',
      title,
      timezone: 'Asia/Kolkata',
      durationMinutes: 30,
      hostAccountId: org.owner.accountId,
      createdByAccountId: org.owner.accountId,
    },
  });
  const { TokenService } = await import('../src/auth/token.service.js');
  const tokens = h.app.get(TokenService);
  const token = await tokens.signMeetingJoinToken(
    { mid: meeting.id, org: org.orgId, role: 'PARTICIPANT' },
    new Date(Date.now() + 86_400_000),
  );
  return { meetingId: meeting.id, token };
}

/** Seed an ACTIVE subscription on a plan that grants branding.whiteLabel (therapy_pro). */
export async function seedWhiteLabelEntitled(h: Harness, org: TestOrg): Promise<void> {
  const plan = await h.prisma.plan.findUnique({ where: { key: 'therapy_pro' } });
  await h.prisma.subscription.create({
    data: {
      organizationId: org.orgId,
      planId: plan?.id ?? null,
      status: 'ACTIVE',
      seats: plan?.baseSeats ?? 1,
      processorSubscriptionRef: `wl_${randomUUID().slice(0, 8)}`,
    },
  });
}

/** Remove the org's subscription (simulate a downgrade that drops white-label). */
export async function dropSubscription(h: Harness, org: TestOrg): Promise<void> {
  await h.prisma.subscription.deleteMany({ where: { organizationId: org.orgId } });
}

/** A strong AA palette used across the surface tests. */
export const AA_PALETTE = { primary: '#1f5fbf', accent: '#0a7c5a', surface: '#ffffff' };
