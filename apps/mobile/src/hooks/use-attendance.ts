import { useQuery } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Feature 013 — the participant self-view, the PUBLIC certificate-verify, and the
 * practitioner attendance report data layers (US1/US2/US6). All over the
 * generated `@repo/api-client` ONLY (Article XIX); server state lives in TanStack
 * Query. Mirrors apps/web's use-attendance + the admin report read.
 *
 *  - the self-view is token-in-handler (the 002 session token, as a Bearer) and
 *    returns ONLY the caller's own record (own-scope, FR-033);
 *  - the public verify is UNAUTHENTICATED — it goes through the shared client but
 *    the endpoint is `@Public()` so any incidental member token is ignored
 *    server-side (a logged-out third party verifies just the same);
 *  - the practitioner report is `attendance:read` (member token), keyset-paged
 *    and filterable by meeting / date range / verdict (read-only on mobile).
 */

export type AttendanceRecordItemDto =
  components['schemas']['AttendanceRecordItemDto'];
export type AttendanceReportDto = components['schemas']['AttendanceReportDto'];
export type CertificateVerificationDto =
  components['schemas']['CertificateVerificationDto'];
export type AttendanceVerdict = AttendanceRecordItemDto['effectiveVerdict'];

const SELF_KEY = 'session-attendance-me';
const VERIFY_KEY = 'certificate-verify';
const REPORT_KEY = 'attendance-report';

/** The caller's own attendance record for a session (own only — FR-033). */
export function useMyAttendance(
  sessionToken: string | null,
  mediaSessionId: string | null,
  options: { enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) &&
    sessionToken !== null &&
    sessionToken !== '' &&
    mediaSessionId !== null;
  return useQuery({
    queryKey: [SELF_KEY, mediaSessionId, sessionToken],
    enabled,
    queryFn: async (): Promise<AttendanceRecordItemDto> =>
      unwrap(
        await apiClient.GET('/sessions/{mediaSessionId}/attendance/me', {
          params: { path: { mediaSessionId: mediaSessionId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

/** Public certificate verification by token (always 200; data-minimized). */
export function useVerifyCertificate(
  token: string | null,
  options: { enabled?: boolean } = {},
) {
  const enabled = (options.enabled ?? true) && token !== null && token !== '';
  return useQuery({
    queryKey: [VERIFY_KEY, token],
    enabled,
    retry: false,
    queryFn: async (): Promise<CertificateVerificationDto> =>
      unwrap(
        await apiClient.GET('/verify/certificates/{token}', {
          params: { path: { token: token ?? '' } },
        }),
      ),
  });
}

export interface AttendanceReportFilters {
  meetingId?: string;
  from?: string;
  to?: string;
  verdict?: AttendanceVerdict;
  cursor?: string;
  limit?: number;
}

/** The practitioner attendance report (per-meeting + date range — read-only). */
export function useAttendanceReport(
  orgId: string | null,
  filters: AttendanceReportFilters = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [REPORT_KEY, orgId, filters],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<AttendanceReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/attendance', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.meetingId !== undefined
                ? { meetingId: filters.meetingId }
                : {}),
              ...(filters.from !== undefined ? { from: filters.from } : {}),
              ...(filters.to !== undefined ? { to: filters.to } : {}),
              ...(filters.verdict !== undefined
                ? { verdict: filters.verdict }
                : {}),
              ...(filters.cursor !== undefined
                ? { cursor: filters.cursor }
                : {}),
              ...(filters.limit !== undefined ? { limit: filters.limit } : {}),
            },
          },
        }),
      ),
  });
}

export const attendanceQueryKeys = {
  self: SELF_KEY,
  verify: VERIFY_KEY,
  report: REPORT_KEY,
} as const;
