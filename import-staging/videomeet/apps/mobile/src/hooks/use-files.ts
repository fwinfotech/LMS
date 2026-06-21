import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { apiBaseUrl } from '../lib/app-config';
import { unwrap } from '../lib/api-error';

/**
 * Feature 010 — the mobile file data layer (US1/US2). Mirrors apps/web's
 * use-files: the role-gated list, the upload-authorize/finalize, the signed
 * access-URL issuance, and the org-scoped version history all go through the
 * generated `@repo/api-client` ONLY (Article XIX). The signed upload PUT + the
 * content GET are DIRECT fetches to the capability URLs (presigned-style, NOT
 * generated-client calls — the documented Article XIX seam). The list is
 * role-gated server-side (default-deny — a non-granted file is absent); the
 * client never authorizes. Typed-envelope errors surface by `code`.
 */

export type FileListPageDto = components['schemas']['FileListPageDto'];
export type FileListItemDto = components['schemas']['FileListItemDto'];
export type UploadAuthorizationDto =
  components['schemas']['UploadAuthorizationDto'];
export type OrgFileDto = components['schemas']['OrgFileDto'];
export type FileAccessUrlDto = components['schemas']['FileAccessUrlDto'];
export type FileVersionDto = components['schemas']['FileVersionDto'];
export type FileAccessLogDto = components['schemas']['FileAccessLogDto'];

const FILE_LIST_KEY = 'session-files';
const FILE_LOG_KEY = 'org-file-access-log';

/** The role-gated list of files the caller may see (default-deny). Not audited. */
export function useFileList(
  sessionToken: string | null,
  meetingId: string | null,
  options: { enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) &&
    sessionToken !== null &&
    sessionToken !== '' &&
    meetingId !== null;
  return useQuery({
    queryKey: [FILE_LIST_KEY, meetingId, sessionToken],
    enabled,
    queryFn: async (): Promise<FileListPageDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/files', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

/** A file's version history + access log (org-scoped, file:read — FR-014). */
export function useFileAccessLog(
  orgId: string | null,
  fileId: string | null,
  options: { enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) && orgId !== null && fileId !== null;
  return useQuery({
    queryKey: [FILE_LOG_KEY, orgId, fileId],
    enabled,
    queryFn: async (): Promise<FileAccessLogDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/files/{fileId}/access-log', {
          params: { path: { orgId: orgId ?? '', fileId: fileId ?? '' } },
        }),
      ),
  });
}

function useFileInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [FILE_LIST_KEY] });
  };
}

/** Authorize a NEW file upload (host/assistant/admin). (US1) */
export function useAuthorizeUpload(meetingId: string) {
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      displayName: string;
      declaredType: string;
      declaredSize: number;
    }): Promise<UploadAuthorizationDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/files/authorize', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
  });
}

/** Finalize an upload (idempotently consume + run the scan gate). (US1) */
export function useFinalizeUpload(meetingId: string) {
  const invalidate = useFileInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      fileId: string;
      uploadAuthorizationId: string;
    }): Promise<OrgFileDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/files/{fileId}/finalize', {
          params: { path: { meetingId, fileId: input.fileId } },
          body: {
            sessionToken: input.sessionToken,
            uploadAuthorizationId: input.uploadAuthorizationId,
          },
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Issue a signed access URL (default-deny, capability-bounded, logged). (US2) */
export function useIssueFileAccess() {
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      fileId: string;
      capability: 'VIEW' | 'DOWNLOAD';
      versionId?: string;
    }): Promise<FileAccessUrlDto> =>
      unwrap(
        await apiClient.POST('/files/{fileId}/access', {
          params: { path: { fileId: input.fileId } },
          body: {
            sessionToken: input.sessionToken,
            capability: input.capability,
            ...(input.versionId !== undefined
              ? { versionId: input.versionId }
              : {}),
          },
        }),
      ),
  });
}

/**
 * PUT raw bytes to a signed upload capability URL — a DIRECT fetch (NOT a
 * generated-client call, the documented Article XIX seam). Returns the result.
 */
export async function putFileBytes(
  uploadUrl: string,
  bytes: ArrayBuffer,
): Promise<{ ok: boolean; status: number }> {
  const res = await fetch(`${apiBaseUrl}${uploadUrl}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: bytes,
  });
  return { ok: res.ok, status: res.status };
}

/** Absolute content URL (preview/download) for a signed access URL. */
export function fileContentUrl(accessUrl: string): string {
  return `${apiBaseUrl}${accessUrl}`;
}

export const fileQueryKeys = {
  list: FILE_LIST_KEY,
  accessLog: FILE_LOG_KEY,
} as const;
