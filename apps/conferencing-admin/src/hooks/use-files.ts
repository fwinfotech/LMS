import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * The admin file-library + access-log data layer (FR-014). Read-only library +
 * per-file access-log over the generated `@repo/conferencing-api-client` only (Article XIX), using
 * the `file:read` permission (Owner/Admin/Auditor). Grant/revoke go through the PUBLIC
 * host surface (a host/admin session token) — there is no admin grant/revoke route
 * (FR-014). Tenant isolation + the permission check are enforced server-side (a
 * foreign org → 404; a member lacking `file:read` → 403).
 */

export type FileLibraryPageDto = components['schemas']['FileLibraryPageDto'];
export type FileLibraryItemDto = components['schemas']['FileLibraryItemDto'];
export type FileAccessLogDto = components['schemas']['FileAccessLogDto'];
export type FileGrantDto = components['schemas']['FileGrantDto'];

const LIBRARY_KEY = 'admin-file-library';
const ACCESS_LOG_KEY = 'admin-file-access-log';

/** The org's files (lifecycle facts + status), scoped + paginated. */
export function useFileLibrary(
  orgId: string | null,
  filters: { meetingId?: string; status?: string } = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [LIBRARY_KEY, orgId, filters.meetingId ?? null, filters.status ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<FileLibraryPageDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/files', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.meetingId !== undefined ? { meetingId: filters.meetingId } : {}),
              ...(filters.status !== undefined ? { status: filters.status } : {}),
            },
          },
        }),
      ),
  });
}

/** A file's access log (version history + every file.* event in order). */
export function useFileAccessLog(
  orgId: string | null,
  fileId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [ACCESS_LOG_KEY, orgId, fileId],
    enabled: (options.enabled ?? false) && orgId !== null && fileId !== null,
    queryFn: async (): Promise<FileAccessLogDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/files/{fileId}/access-log', {
          params: { path: { orgId: orgId ?? '', fileId: fileId ?? '' } },
        }),
      ),
  });
}

/** Grant access on a file (host/admin, via the PUBLIC surface — a session token). */
export function useGrantFileAccess(meetingId: string) {
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      fileId: string;
      subjectType: 'ROLE' | 'USER';
      subjectRole?: string;
      subjectAccountId?: string;
      subjectGuestId?: string;
      capability: 'VIEW' | 'DOWNLOAD';
    }): Promise<FileGrantDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/files/{fileId}/grants', {
          params: { path: { meetingId, fileId: input.fileId } },
          body: {
            sessionToken: input.sessionToken,
            subjectType: input.subjectType,
            ...(input.subjectRole !== undefined ? { subjectRole: input.subjectRole } : {}),
            ...(input.subjectAccountId !== undefined
              ? { subjectAccountId: input.subjectAccountId }
              : {}),
            ...(input.subjectGuestId !== undefined ? { subjectGuestId: input.subjectGuestId } : {}),
            capability: input.capability,
          },
        }),
      ),
  });
}

/** Revoke a grant (host/admin, via the PUBLIC surface — incl. post-session). */
export function useRevokeFileGrant(meetingId: string) {
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      fileId: string;
      grantId: string;
    }): Promise<FileGrantDto> =>
      unwrap(
        await apiClient.DELETE('/session/{meetingId}/files/{fileId}/grants/{grantId}', {
          params: { path: { meetingId, fileId: input.fileId, grantId: input.grantId } },
          body: { sessionToken: input.sessionToken },
        }),
      ),
  });
}

export const fileQueryKeys = { library: LIBRARY_KEY, accessLog: ACCESS_LOG_KEY } as const;
