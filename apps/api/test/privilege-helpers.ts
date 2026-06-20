import { api, type Harness } from './helpers.js';

/**
 * Feature 030 privilege/seal REST helpers (the 008 recording-helpers.ts pattern). The
 * host write DTOs carry the session token in the body; the privilege/seal state read +
 * the manifest read take the caller token as a Bearer.
 */

export async function markPrivilegeStart(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: { label?: string; reason?: string } = {},
) {
  return api(h, 'POST', `/session/${meetingId}/privilege/mark/start`, {
    body: { sessionToken, ...body },
  });
}

export async function markPrivilegeStop(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/privilege/mark/stop`, {
    body: { sessionToken },
  });
}

export async function getPrivilegeState(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'GET', `/session/${meetingId}/privilege`, { token: sessionToken });
}

export async function sealSession(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  reason?: string,
) {
  return api(h, 'POST', `/session/${meetingId}/seal`, {
    body: { sessionToken, ...(reason !== undefined ? { reason } : {}) },
  });
}

export async function unsealSession(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/unseal`, {
    body: { sessionToken },
  });
}

export async function getManifest(
  h: Harness,
  callerToken: string,
  recordingId: string,
) {
  return api(h, 'GET', `/recordings/${recordingId}/manifest`, { token: callerToken });
}
