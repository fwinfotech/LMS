import { Injectable } from '@nestjs/common';
import type {
  MalwareScanInput,
  MalwareScanResult,
} from '../src/files/malware-scan.port.js';
import { api, type Harness } from './helpers.js';

/**
 * Feature 010 files REST + scan-stub helpers (the 005/006/007/008 *-helpers.ts
 * pattern). The host/uploader write DTOs carry the session token in the body; the
 * signed upload PUT + the signed content GET carry their capability token in
 * `?token=` (NOT the session token).
 */

// --- driveable MalwareScanPort test stub -------------------------------------

/**
 * A module-level scan config so a test can drive the gate's three paths
 * deterministically: 'PASSED' (the file becomes ACTIVE at finalize), 'FAILED' (the
 * file → QUARANTINED), or 'PENDING' ("leave pending" — the file stays PENDING_UPLOAD
 * and is never openable). The DEFAULT is PASSED.
 */
export const fileScanConfig: { next: 'PASSED' | 'FAILED' | 'PENDING' } = {
  next: 'PASSED',
};

/** Set the next scan result + reset; call before authorize/finalize in a test. */
export function setNextScanResult(result: 'PASSED' | 'FAILED' | 'PENDING'): void {
  fileScanConfig.next = result;
}

@Injectable()
export class DriveableMalwareScanAdapter {
  async scan(input: MalwareScanInput): Promise<MalwareScanResult> {
    void input;
    return { status: fileScanConfig.next, backend: 'test-stub' };
  }
}

// --- upload helpers ----------------------------------------------------------

export async function authorizeUpload(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: { displayName?: string; declaredType?: string; declaredSize?: number } = {},
) {
  return api(h, 'POST', `/session/${meetingId}/files/authorize`, {
    body: {
      sessionToken,
      displayName: body.displayName ?? 'intake-form.pdf',
      declaredType: body.declaredType ?? 'application/pdf',
      declaredSize: body.declaredSize ?? 24,
    },
  });
}

export async function authorizeNewVersion(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  fileId: string,
  body: { displayName?: string; declaredType?: string; declaredSize?: number } = {},
) {
  return api(h, 'POST', `/session/${meetingId}/files/${fileId}/versions/authorize`, {
    body: {
      sessionToken,
      displayName: body.displayName ?? 'intake-form.pdf',
      declaredType: body.declaredType ?? 'application/pdf',
      declaredSize: body.declaredSize ?? 24,
    },
  });
}

/** PUT raw bytes to a signed upload capability URL (a direct fetch, not the client). */
export async function putUpload(
  h: Harness,
  uploadUrl: string,
  bytes: Uint8Array | string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = `${h.baseUrl}${uploadUrl}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: typeof bytes === 'string' ? bytes : Buffer.from(bytes),
  });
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

export async function finalizeUpload(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  fileId: string,
  uploadAuthorizationId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/files/${fileId}/finalize`, {
    body: { sessionToken, uploadAuthorizationId },
  });
}

/**
 * The full upload flow: authorize → PUT bytes → finalize, returning the finalized
 * `<orgFile>` response + the fileId. The scan result is whatever fileScanConfig.next
 * is at finalize time (default PASSED → ACTIVE).
 */
export async function uploadFile(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  options: {
    displayName?: string;
    declaredType?: string;
    bytes?: Uint8Array | string;
    scanResult?: 'PASSED' | 'FAILED' | 'PENDING';
  } = {},
): Promise<{ fileId: string; finalize: { status: number; body: Record<string, unknown> } }> {
  const bytes = options.bytes ?? new TextEncoder().encode('videomeet-file-bytes');
  const declaredSize =
    typeof bytes === 'string' ? new TextEncoder().encode(bytes).byteLength : bytes.byteLength;
  const auth = await authorizeUpload(h, sessionToken, meetingId, {
    ...(options.displayName !== undefined ? { displayName: options.displayName } : {}),
    ...(options.declaredType !== undefined ? { declaredType: options.declaredType } : {}),
    declaredSize,
  });
  const fileId = auth.body['fileId'] as string;
  const uploadUrl = auth.body['uploadUrl'] as string;
  const authId = auth.body['fileId'] !== undefined ? extractAuthId(uploadUrl) : '';
  void authId;
  await putUpload(h, uploadUrl, bytes);
  if (options.scanResult !== undefined) setNextScanResult(options.scanResult);
  // The uploadAuthorizationId is read from the DB (the finalize body needs it).
  const authRow = await h.prisma.fileUploadAuthorization.findFirst({
    where: { fileId },
    orderBy: { issuedAt: 'desc' },
  });
  const finalize = await finalizeUpload(
    h,
    sessionToken,
    meetingId,
    fileId,
    authRow?.id ?? '',
  );
  return { fileId, finalize };
}

function extractAuthId(uploadUrl: string): string {
  void uploadUrl;
  return '';
}

// --- access helpers ----------------------------------------------------------

export async function listFiles(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/files`, { token: sessionToken });
}

export async function issueFileAccess(
  h: Harness,
  sessionToken: string,
  fileId: string,
  capability: 'VIEW' | 'DOWNLOAD',
  versionId?: string,
) {
  return api(h, 'POST', `/files/${fileId}/access`, {
    body: {
      sessionToken,
      capability,
      ...(versionId !== undefined ? { versionId } : {}),
    },
  });
}

/** Fetch the signed content URL directly (the capability URL — a raw GET). */
export async function fetchContent(
  h: Harness,
  fileId: string,
  token: string,
): Promise<{
  status: number;
  contentType: string | null;
  disposition: string | null;
  body: string;
}> {
  const url = `${h.baseUrl}/files/${fileId}/content?token=${encodeURIComponent(token)}`;
  const res = await fetch(url, { method: 'GET' });
  const body = await res.text();
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    disposition: res.headers.get('content-disposition'),
    body,
  };
}

/** Fetch a content URL at a path different from the token's file (cross-file). */
export async function fetchContentAtPath(
  h: Harness,
  pathFileId: string,
  token: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = `${h.baseUrl}/files/${pathFileId}/content?token=${encodeURIComponent(token)}`;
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

// --- grant helpers -----------------------------------------------------------

export async function grantFile(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  fileId: string,
  body: {
    subjectType: 'ROLE' | 'USER';
    subjectRole?: string;
    subjectAccountId?: string;
    subjectGuestId?: string;
    capability: 'VIEW' | 'DOWNLOAD';
  },
) {
  return api(h, 'POST', `/session/${meetingId}/files/${fileId}/grants`, {
    body: { sessionToken, ...body },
  });
}

export async function revokeFileGrant(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  fileId: string,
  grantId: string,
) {
  return api(h, 'DELETE', `/session/${meetingId}/files/${fileId}/grants/${grantId}`, {
    body: { sessionToken },
  });
}

export async function listFileGrants(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  fileId: string,
) {
  return api(h, 'GET', `/session/${meetingId}/files/${fileId}/grants`, {
    token: sessionToken,
  });
}

// --- admin (@OrgScoped) helpers ----------------------------------------------

export async function listFileLibrary(
  h: Harness,
  orgId: string,
  token: string,
  query = '',
) {
  return api(h, 'GET', `/orgs/${orgId}/files${query}`, { token });
}

export async function getFileAccessLog(
  h: Harness,
  orgId: string,
  fileId: string,
  token: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/files/${fileId}/access-log`, { token });
}
