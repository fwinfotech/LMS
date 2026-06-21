import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery } from '@tanstack/react-query';

import { toApiRequestError, unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * The analytics data layer (feature 018). TanStack Query reads over the generated client only
 * (Article XIX): usage / practitioner / revenue / vertical / compliance-summary, plus the export
 * mutation. analytics:read gates every read; revenue additionally requires billing:read; HOST is
 * own-scoped; foreign org → 404; bad range → 409 — all server-enforced. No bespoke fetch.
 */

export type AnalyticsReportDto = components['schemas']['AnalyticsReportDto'];
export type AnalyticsExportRequestDto = components['schemas']['AnalyticsExportRequestDto'];

const KEY = 'analytics';

export interface RangeParams {
  preset?: 'last7' | 'last30' | 'last90';
  from?: string;
  to?: string;
}

function rangeQuery(range: RangeParams): Record<string, string> {
  const q: Record<string, string> = {};
  if (range.preset !== undefined) q['preset'] = range.preset;
  if (range.from !== undefined) q['from'] = range.from;
  if (range.to !== undefined) q['to'] = range.to;
  return q;
}

export function useUsageAnalytics(orgId: string | null, range: RangeParams) {
  return useQuery({
    queryKey: [KEY, 'usage', orgId, range],
    enabled: orgId !== null,
    queryFn: async (): Promise<AnalyticsReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/analytics/usage', {
          params: { path: { orgId: orgId ?? '' }, query: rangeQuery(range) },
        }),
      ),
  });
}

export function usePractitionerAnalytics(
  orgId: string | null,
  range: RangeParams,
  hostAccountId?: string,
) {
  return useQuery({
    queryKey: [KEY, 'practitioner', orgId, range, hostAccountId],
    enabled: orgId !== null,
    queryFn: async (): Promise<AnalyticsReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/analytics/practitioner', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...rangeQuery(range),
              ...(hostAccountId !== undefined ? { hostAccountId } : {}),
            },
          },
        }),
      ),
  });
}

export function useRevenueAnalytics(
  orgId: string | null,
  range: RangeParams,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEY, 'revenue', orgId, range],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<AnalyticsReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/analytics/revenue', {
          params: { path: { orgId: orgId ?? '' }, query: rangeQuery(range) },
        }),
      ),
  });
}

export function useVerticalAnalytics(
  orgId: string | null,
  range: RangeParams,
  vertical?: 'LEGAL' | 'THERAPY' | 'EDUCATION' | 'FITNESS',
) {
  return useQuery({
    queryKey: [KEY, 'vertical', orgId, range, vertical],
    enabled: orgId !== null,
    queryFn: async (): Promise<AnalyticsReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/analytics/vertical', {
          params: {
            path: { orgId: orgId ?? '' },
            query: { ...rangeQuery(range), ...(vertical !== undefined ? { vertical } : {}) },
          },
        }),
      ),
  });
}

export function useComplianceSummaryAnalytics(orgId: string | null, range: RangeParams) {
  return useQuery({
    queryKey: [KEY, 'compliance-summary', orgId, range],
    enabled: orgId !== null,
    queryFn: async (): Promise<AnalyticsReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/analytics/compliance-summary', {
          params: { path: { orgId: orgId ?? '' }, query: rangeQuery(range) },
        }),
      ),
  });
}

export function useExportAnalytics(orgId: string) {
  return useMutation({
    mutationFn: async (body: AnalyticsExportRequestDto): Promise<string> => {
      const result = await apiClient.POST('/orgs/{orgId}/analytics/export', {
        params: { path: { orgId } },
        body,
        parseAs: 'text',
      });
      if (!result.response.ok) {
        throw toApiRequestError(result.error, result.response);
      }
      return typeof result.data === 'string' ? result.data : '';
    },
  });
}

export const analyticsQueryKeys = { analytics: KEY } as const;
