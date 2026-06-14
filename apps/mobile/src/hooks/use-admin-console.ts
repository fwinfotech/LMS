import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Feature 014 (admin console) — the org-administration data layer over the
 * generated `@repo/api-client` ONLY (Article XIX). Covers the dashboard, the
 * compliance-readiness checklist, the org meeting-defaults editor, the
 * per-data-class retention editor, the legal-hold register, and the redacted
 * support-diagnostics view. Server state lives in TanStack Query, keyed by org.
 * Mirrors apps/admin's use-dashboard / use-compliance / use-org-defaults /
 * use-retention / use-legal-holds / use-diagnostics hooks.
 *
 * Reads use `org:settings:read` / `compliance:read` / `retention:read` /
 * `diagnostics:read`; writes are mutating + privileged (MFA-gated server-side):
 * `org:settings:update`, `retention:manage`, `legalhold:manage`. The mobile UI
 * gates the manage controls by role, but authorization is always server-side
 * (default-deny, Article VI): foreign org → 404, non-permitted → 403, no MFA → 403.
 */

export type DashboardDto = components['schemas']['DashboardDto'];
export type ComplianceDto = components['schemas']['ComplianceDto'];
export type ChecklistItemDto = components['schemas']['ChecklistItemDto'];
export type OrgMeetingDefaultsDto =
  components['schemas']['OrgMeetingDefaultsDto'];
export type UpdateOrgMeetingDefaultsDto =
  components['schemas']['UpdateOrgMeetingDefaultsDto'];
export type RetentionListDto = components['schemas']['RetentionListDto'];
export type RetentionItemDto = components['schemas']['RetentionItemDto'];
export type UpdateRetentionDto = components['schemas']['UpdateRetentionDto'];
export type LegalHoldListDto = components['schemas']['LegalHoldListDto'];
export type LegalHoldDto = components['schemas']['LegalHoldDto'];
export type PlaceLegalHoldDto = components['schemas']['PlaceLegalHoldDto'];
export type LiftLegalHoldDto = components['schemas']['LiftLegalHoldDto'];
export type OperationalHealthDto =
  components['schemas']['OperationalHealthDto'];
export type SessionTimelineResponseDto =
  components['schemas']['SessionTimelineResponseDto'];

export type RetentionDataClass = RetentionItemDto['dataClass'];

const KEYS = {
  dashboard: 'admin-dashboard',
  compliance: 'admin-compliance',
  defaults: 'admin-org-defaults',
  retention: 'admin-retention',
  legalHolds: 'admin-legal-holds',
  diagnosticsHealth: 'admin-diagnostics-health',
  diagnosticsTimeline: 'admin-diagnostics-timeline',
} as const;

/** The composed org dashboard (counts + activity + health band + checklist summary). */
export function useDashboard(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.dashboard, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<DashboardDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/dashboard', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

/** The compliance-readiness health score + checklist. */
export function useCompliance(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.compliance, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<ComplianceDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/compliance', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

/** The org meeting-defaults (admission/recording/layout/chat/share/reminders). */
export function useOrgDefaults(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.defaults, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<OrgMeetingDefaultsDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/meeting-defaults', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

/** Replace the org meeting-defaults (privileged, MFA-gated). */
export function useUpdateOrgDefaults(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      body: UpdateOrgMeetingDefaultsDto,
    ): Promise<OrgMeetingDefaultsDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/admin/meeting-defaults', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.defaults, orgId] });
    },
  });
}

/** The per-data-class retention list. */
export function useRetention(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.retention, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<RetentionListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/retention', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

/** Set one data-class's retention (privileged, MFA-gated). */
export function useUpdateRetention(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      dataClass: RetentionDataClass;
      body: UpdateRetentionDto;
    }): Promise<RetentionItemDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/admin/retention/{dataClass}', {
          params: { path: { orgId, dataClass: input.dataClass } },
          body: input.body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.retention, orgId] });
    },
  });
}

/** The org legal-hold register (filter by status/data-class). */
export function useLegalHolds(
  orgId: string | null,
  filters: { status?: 'ACTIVE' | 'LIFTED' } = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.legalHolds, orgId, filters.status ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<LegalHoldListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/legal-holds', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.status !== undefined ? { status: filters.status } : {}),
            },
          },
        }),
      ),
  });
}

/** Place a legal hold (privileged, MFA-gated). */
export function usePlaceLegalHold(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: PlaceLegalHoldDto): Promise<LegalHoldDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/admin/legal-holds', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.legalHolds, orgId] });
    },
  });
}

/** Lift a legal hold (privileged, MFA-gated; double-lift → 409). */
export function useLiftLegalHold(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id: string;
      body?: LiftLegalHoldDto;
    }): Promise<LegalHoldDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/admin/legal-holds/{id}/lift', {
          params: { path: { orgId, id: input.id } },
          body: input.body ?? {},
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEYS.legalHolds, orgId] });
    },
  });
}

/** Operational component health for the redacted support view. */
export function useDiagnosticsHealth(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.diagnosticsHealth, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<OperationalHealthDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/diagnostics/health', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

/** A SUPPORT-redacted session timeline (bodies/files/media stripped server-side). */
export function useDiagnosticsTimeline(
  orgId: string | null,
  sessionRef: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEYS.diagnosticsTimeline, orgId, sessionRef],
    enabled:
      (options.enabled ?? false) &&
      orgId !== null &&
      sessionRef !== null &&
      sessionRef !== '',
    queryFn: async (): Promise<SessionTimelineResponseDto> =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/admin/diagnostics/sessions/{sessionRef}/timeline',
          {
            params: {
              path: { orgId: orgId ?? '', sessionRef: sessionRef ?? '' },
            },
          },
        ),
      ),
  });
}

export const adminConsoleQueryKeys = KEYS;
