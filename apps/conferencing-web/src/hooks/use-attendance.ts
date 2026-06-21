import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T088 — the participant self-view + the PUBLIC certificate-verify data layer (US1/US6).
 * Both over the generated `@repo/conferencing-api-client` only (Article XIX). The self-view is token-in-
 * handler (the 002 session token, as a Bearer); the public verify is UNAUTHENTICATED — it
 * goes through the shared client, but the endpoint is `@Public()` so any incidental member
 * token is ignored server-side (a logged-out third party verifies just the same).
 */

export type AttendanceRecordItemDto = components['schemas']['AttendanceRecordItemDto'];
export type CertificateVerificationDto = components['schemas']['CertificateVerificationDto'];

const SELF_KEY = 'session-attendance-me';
const VERIFY_KEY = 'certificate-verify';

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
export function useVerifyCertificate(token: string | null, options: { enabled?: boolean } = {}) {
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

export const attendanceQueryKeys = { self: SELF_KEY, verify: VERIFY_KEY } as const;
