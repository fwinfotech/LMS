import { api, type Harness } from './helpers.js';

/**
 * Feature 008 recording REST helpers (the 005/006/007 *-helpers.ts pattern). The
 * host write DTOs carry the session token in the body; the recording-state read
 * takes the session token as a Bearer; the signed media GET takes the access token
 * in `?token=` (NOT the session token).
 */

export async function startRecording(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/recording/start`, {
    body: { sessionToken },
  });
}

export async function stopRecording(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/recording/stop`, {
    body: { sessionToken },
  });
}

export async function getRecordingState(
  h: Harness,
  sessionToken: string,
  meetingId: string,
) {
  return api(h, 'GET', `/session/${meetingId}/recording`, { token: sessionToken });
}

export async function issueAccess(
  h: Harness,
  sessionToken: string,
  recordingId: string,
  capability: 'VIEW' | 'DOWNLOAD',
) {
  return api(h, 'POST', `/recordings/${recordingId}/access`, {
    body: { sessionToken, capability },
  });
}

/** Fetch the signed media URL directly (the capability URL — a raw GET, not the client). */
export async function fetchMedia(
  h: Harness,
  recordingId: string,
  token: string,
): Promise<{ status: number; contentType: string | null; body: string }> {
  const url = `${h.baseUrl}/recordings/${recordingId}/media?token=${encodeURIComponent(token)}`;
  const res = await fetch(url, { method: 'GET' });
  const body = await res.text();
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    body,
  };
}

/** Fetch a media URL using a path different from the token's recording (cross-recording). */
export async function fetchMediaAtPath(
  h: Harness,
  pathRecordingId: string,
  token: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = `${h.baseUrl}/recordings/${pathRecordingId}/media?token=${encodeURIComponent(token)}`;
  const res = await fetch(url, { method: 'GET' });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = { raw: text };
    }
  }
  return { status: res.status, body };
}

// --- admin (@OrgScoped) helpers ----------------------------------------------

export async function listRecordings(
  h: Harness,
  orgId: string,
  token: string,
  query = '',
) {
  return api(h, 'GET', `/orgs/${orgId}/recordings${query}`, { token });
}

export async function getAccessLog(
  h: Harness,
  orgId: string,
  recordingId: string,
  token: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/recordings/${recordingId}/access-log`, {
    token,
  });
}

export async function verifyRecording(
  h: Harness,
  orgId: string,
  recordingId: string,
  token: string,
) {
  return api(h, 'POST', `/orgs/${orgId}/recordings/${recordingId}/verify`, {
    token,
    body: {},
  });
}
