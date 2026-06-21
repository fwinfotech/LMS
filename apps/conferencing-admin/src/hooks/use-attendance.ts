import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiBaseUrl, apiClient, getSession } from './use-auth';

/**
 * T079 — the admin attendance data layer (US3/US4/US5/US6). Report/list reads, the override
 * + issue + revoke mutations over the generated `@repo/conferencing-api-client` ONLY (Article XIX). The
 * CSV/PDF export is a DIRECT browser GET to the export URL (a download — NOT a generated-client
 * call). `attendance:read`/`attendance:manage` + tenant isolation are enforced server-side
 * (a foreign org → 404; a member lacking the permission → 403).
 */

export type AttendanceReportDto = components['schemas']['AttendanceReportDto'];
export type AttendanceRecordItemDto = components['schemas']['AttendanceRecordItemDto'];
export type CertificateListDto = components['schemas']['CertificateListDto'];
export type CertificateDto = components['schemas']['CertificateDto'];
export type CertificateIssuanceResultDto = components['schemas']['CertificateIssuanceResultDto'];

export interface AttendanceReportFilters {
  meetingId?: string;
  mediaSessionId?: string;
  participantKey?: string;
  from?: string;
  to?: string;
  verdict?: 'PRESENT' | 'PARTIAL' | 'ABSENT';
}

const REPORT_KEY = 'admin-attendance-report';
const CERTIFICATES_KEY = 'admin-attendance-certificates';

function cleanQuery(filters: AttendanceReportFilters): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(filters)) {
    if (typeof v === 'string' && v.length > 0) out[k] = v;
  }
  return out;
}

/** The attendance report (per-session + date-range), scoped + filtered. */
export function useAttendanceReport(
  orgId: string | null,
  filters: AttendanceReportFilters = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [REPORT_KEY, orgId, JSON.stringify(filters)],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<AttendanceReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/attendance', {
          params: { path: { orgId: orgId ?? '' }, query: cleanQuery(filters) },
        }),
      ),
  });
}

/** The org's certificates, scoped + filtered. */
export function useCertificates(
  orgId: string | null,
  filters: { meetingId?: string; mediaSessionId?: string } = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [CERTIFICATES_KEY, orgId, JSON.stringify(filters)],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<CertificateListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/certificates', {
          params: { path: { orgId: orgId ?? '' }, query: cleanQuery(filters) },
        }),
      ),
  });
}

/** Host-verified override of a single record's verdict — attendance:manage. */
export function useOverrideAttendance(orgId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      recordId: string;
      verdict: 'PRESENT' | 'PARTIAL' | 'ABSENT';
      reason?: string;
    }): Promise<AttendanceRecordItemDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/attendance/{recordId}/override', {
          params: { path: { orgId, recordId: input.recordId } },
          body: {
            verdict: input.verdict,
            ...(input.reason !== undefined && input.reason.length > 0
              ? { reason: input.reason }
              : {}),
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [REPORT_KEY, orgId] });
    },
  });
}

/** Issue certificates for a session's present subjects (idempotent) — attendance:manage. */
export function useIssueCertificates(orgId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (mediaSessionId: string): Promise<CertificateIssuanceResultDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/sessions/{mediaSessionId}/certificates{issue}', {
          params: { path: { orgId, mediaSessionId } },
          body: {},
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [CERTIFICATES_KEY, orgId] });
    },
  });
}

/** Revoke a certificate (idempotent) — attendance:manage. */
export function useRevokeCertificate(orgId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      certificateId: string;
      reason?: string;
    }): Promise<CertificateDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/certificates/{certificateId}/revoke', {
          params: { path: { orgId, certificateId: input.certificateId } },
          body: {
            ...(input.reason !== undefined && input.reason.length > 0
              ? { reason: input.reason }
              : {}),
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [CERTIFICATES_KEY, orgId] });
    },
  });
}

/**
 * Build the absolute export URL (CSV/PDF). The artifact is fetched as a DIRECT browser GET
 * with the member access token in the Authorization header (NOT a generated-client call —
 * it returns binary/text, not the typed schema). Returns the blob + filename.
 */
export async function downloadAttendanceExport(
  orgId: string,
  filters: AttendanceReportFilters,
  format: 'csv' | 'pdf',
): Promise<{ blob: Blob; filename: string }> {
  const session = getSession();
  const query = new URLSearchParams({ ...cleanQuery(filters), format });
  const url = `${apiBaseUrl}/orgs/${orgId}/attendance/export?${query.toString()}`;
  const res = await fetch(url, {
    headers:
      session?.accessToken !== undefined ? { authorization: `Bearer ${session.accessToken}` } : {},
  });
  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }
  const blob = await res.blob();
  return { blob, filename: `attendance.${format}` };
}

export const attendanceQueryKeys = {
  report: REPORT_KEY,
  certificates: CERTIFICATES_KEY,
} as const;
