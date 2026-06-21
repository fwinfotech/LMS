import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiBaseUrl, apiClient } from './use-auth';

/**
 * The admin recording-library + access-log + integrity-verify data layer (US6/US4).
 * Read-only library/access-log over the generated `@repo/conferencing-api-client` only (Article
 * XIX); the integrity-verify is a POST. Uses the `recording:read` permission (mapped
 * to Owner/Admin/Auditor); tenant isolation + the permission check are enforced
 * server-side (a foreign org → 404; a member lacking `recording:read` → 403). The
 * signed media DOWNLOAD is a DIRECT browser GET to the capability URL (NOT a
 * generated-client call, Article XIX) — `issueAccess` mints the URL, the caller
 * opens it.
 */

export type RecordingLibraryPageDto = components['schemas']['RecordingLibraryPageDto'];
export type RecordingLibraryItemDto = components['schemas']['RecordingLibraryItemDto'];
export type RecordingAccessLogDto = components['schemas']['RecordingAccessLogDto'];
export type RecordingAccessUrlDto = components['schemas']['RecordingAccessUrlDto'];
export type RecordingVerifyDto = components['schemas']['RecordingVerifyDto'];

const LIBRARY_KEY = 'admin-recording-library';
const ACCESS_LOG_KEY = 'admin-recording-access-log';

/** The org's recordings (lifecycle facts + status), scoped + paginated. */
export function useRecordingLibrary(
  orgId: string | null,
  filters: { meetingId?: string; status?: string } = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [LIBRARY_KEY, orgId, filters.meetingId ?? null, filters.status ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<RecordingLibraryPageDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/recordings', {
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

/** A recording's access log (issuance + use + denial) + custody trail. */
export function useRecordingAccessLog(
  orgId: string | null,
  recordingId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [ACCESS_LOG_KEY, orgId, recordingId],
    enabled: (options.enabled ?? false) && orgId !== null && recordingId !== null,
    queryFn: async (): Promise<RecordingAccessLogDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/recordings/{recordingId}/access-log', {
          params: { path: { orgId: orgId ?? '', recordingId: recordingId ?? '' } },
        }),
      ),
  });
}

/** Verify a recording's integrity (re-hash) — recording:read. */
export function useVerifyRecording(orgId: string) {
  return useMutation({
    mutationFn: async (recordingId: string): Promise<RecordingVerifyDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/recordings/{recordingId}/verify', {
          params: { path: { orgId, recordingId } },
        }),
      ),
  });
}

/**
 * Issue a signed access URL for a recording (VIEW|DOWNLOAD) via the PUBLIC access
 * endpoint, then return the absolute capability URL the caller opens as a DIRECT
 * browser GET (a presigned-style download — NOT a generated-client call). The admin
 * uses their member access token (resolved server-side to their org role).
 */
export function useIssueRecordingAccess() {
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      recordingId: string;
      capability: 'VIEW' | 'DOWNLOAD';
    }): Promise<{ absoluteUrl: string; capability: 'VIEW' | 'DOWNLOAD'; expiresAt: string }> => {
      const dto = unwrap(
        await apiClient.POST('/recordings/{recordingId}/access', {
          params: { path: { recordingId: input.recordingId } },
          body: { sessionToken: input.sessionToken, capability: input.capability },
        }),
      );
      return {
        absoluteUrl: `${apiBaseUrl}${dto.url}`,
        capability: dto.capability,
        expiresAt: dto.expiresAt,
      };
    },
  });
}

export const recordingQueryKeys = { library: LIBRARY_KEY, accessLog: ACCESS_LOG_KEY } as const;
