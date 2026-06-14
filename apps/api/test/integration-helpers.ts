import { createHmac } from 'node:crypto';
import { api, type ApiResponse, type Harness, type TestOrg } from './helpers.js';
import { stableStringify } from '@repo/shared';

/**
 * Feature 019 integration-test helpers. REST wrappers for the owned integration
 * surfaces + small helpers for the public-API machine-auth path and the inbound
 * signed callback.
 */

// --- Credentials (US4) -------------------------------------------------------

export async function issueCredential(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
): Promise<ApiResponse> {
  return api(h, 'POST', `/orgs/${orgId}/integrations/credentials`, { token, body });
}

export async function listCredentials(
  h: Harness,
  orgId: string,
  token: string,
): Promise<ApiResponse> {
  return api(h, 'GET', `/orgs/${orgId}/integrations/credentials`, { token });
}

export async function rotateCredential(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
): Promise<ApiResponse> {
  return api(h, 'POST', `/orgs/${orgId}/integrations/credentials/${id}/rotate`, {
    token,
  });
}

export async function revokeCredential(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
): Promise<ApiResponse> {
  return api(h, 'POST', `/orgs/${orgId}/integrations/credentials/${id}/revoke`, {
    token,
  });
}

export async function setCredentialScope(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: unknown,
): Promise<ApiResponse> {
  return api(h, 'PATCH', `/orgs/${orgId}/integrations/credentials/${id}/scope`, {
    token,
    body,
  });
}

/** Issue an API_KEY and return its once-shown presented secret + id. */
export async function issueApiKey(
  h: Harness,
  org: TestOrg,
  options: { mappedRole?: string; permissionSubset?: string[]; expiresAt?: string } = {},
): Promise<{ id: string; secret: string; keyId: string }> {
  const res = await issueCredential(h, org.orgId, org.owner.accessToken, {
    kind: 'API_KEY',
    label: 'test-key',
    mappedRole: options.mappedRole ?? 'HOST',
    ...(options.permissionSubset !== undefined
      ? { permissionSubset: options.permissionSubset }
      : {}),
    ...(options.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
  });
  if (res.status !== 201) {
    throw new Error(`issueApiKey failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    id: res.body['id'] as string,
    secret: res.body['secret'] as string,
    keyId: res.body['keyId'] as string,
  };
}

// --- Webhooks (US2) ----------------------------------------------------------

export async function createSubscription(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
): Promise<ApiResponse> {
  return api(h, 'POST', `/orgs/${orgId}/integrations/webhooks`, { token, body });
}

export async function listSubscriptions(
  h: Harness,
  orgId: string,
  token: string,
): Promise<ApiResponse> {
  return api(h, 'GET', `/orgs/${orgId}/integrations/webhooks`, { token });
}

export async function eventCatalog(
  h: Harness,
  orgId: string,
  token: string,
): Promise<ApiResponse> {
  return api(h, 'GET', `/orgs/${orgId}/integrations/webhooks/event-catalog`, {
    token,
  });
}

export async function updateSubscription(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
  body: unknown,
): Promise<ApiResponse> {
  return api(h, 'PATCH', `/orgs/${orgId}/integrations/webhooks/${id}`, { token, body });
}

export async function deleteSubscription(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
): Promise<ApiResponse> {
  return api(h, 'DELETE', `/orgs/${orgId}/integrations/webhooks/${id}`, { token });
}

export async function listDeliveries(
  h: Harness,
  orgId: string,
  token: string,
  query = '',
): Promise<ApiResponse> {
  return api(h, 'GET', `/orgs/${orgId}/integrations/webhooks/deliveries${query}`, {
    token,
  });
}

export async function getDelivery(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
): Promise<ApiResponse> {
  return api(h, 'GET', `/orgs/${orgId}/integrations/webhooks/deliveries/${id}`, {
    token,
  });
}

export async function replayDelivery(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
): Promise<ApiResponse> {
  return api(
    h,
    'POST',
    `/orgs/${orgId}/integrations/webhooks/deliveries/${id}/replay`,
    { token },
  );
}

// --- Calendar (US3) ----------------------------------------------------------

export async function connectCalendar(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
): Promise<ApiResponse> {
  return api(h, 'POST', `/orgs/${orgId}/integrations/calendar/connect`, { token, body });
}

export async function listCalendar(
  h: Harness,
  orgId: string,
  token: string,
): Promise<ApiResponse> {
  return api(h, 'GET', `/orgs/${orgId}/integrations/calendar`, { token });
}

export async function disconnectCalendar(
  h: Harness,
  orgId: string,
  token: string,
  id: string,
): Promise<ApiResponse> {
  return api(h, 'POST', `/orgs/${orgId}/integrations/calendar/${id}/disconnect`, {
    token,
  });
}

// --- Inbound (US5) -----------------------------------------------------------

/** Sign an inbound body the way the service expects (HMAC over canonical bytes). */
export function signInbound(body: unknown, secret: string): string {
  const canonical = stableStringify(body ?? {});
  return 'sha256=' + createHmac('sha256', secret).update(canonical).digest('hex');
}

export async function postInbound(
  h: Harness,
  connectionId: string,
  body: unknown,
  signature: string,
): Promise<ApiResponse> {
  return api(h, 'POST', `/integrations/inbound/calendar/${connectionId}`, {
    body,
    headers: { 'x-calendar-signature': signature },
  });
}

// --- Public API (US1) --------------------------------------------------------

/** Create a meeting via a member token (used to exercise the meeting-lifecycle fan-out). */
export async function createMeeting(
  h: Harness,
  orgId: string,
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<ApiResponse> {
  const startsAt = new Date(Date.now() + 60 * 60_000).toISOString();
  return api(h, 'POST', `/orgs/${orgId}/meetings`, {
    token,
    body: {
      type: 'SCHEDULED',
      title: 'Integration test meeting',
      startsAt,
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      ...overrides,
    },
  });
}
