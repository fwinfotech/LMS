import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Feature 018 — the analytics data layer over `@repo/conferencing-api-client` ONLY (Article XIX).
 * Usage / vertical / revenue read-models (derived facts only — never hot tables),
 * each with a date-range preset. `analytics:read` gates every read; revenue
 * additionally requires `billing:read`; bad range → 409; foreign org → 404 — all
 * server-enforced. Mirrors apps/admin's use-analytics. On mobile we render the
 * accessible data-table (numbers, suppression as TEXT) — no native chart deps.
 */

export type AnalyticsReportDto = components['schemas']['AnalyticsReportDto'];
export type AnalyticsSeriesDto = components['schemas']['AnalyticsSeriesDto'];
export type AnalyticsPointDto = components['schemas']['AnalyticsPointDto'];
export type AnalyticsTotalDto = components['schemas']['AnalyticsTotalDto'];

export type RangePreset = 'last7' | 'last30' | 'last90';
export type AnalyticsVertical = 'LEGAL' | 'THERAPY' | 'EDUCATION' | 'FITNESS';

const KEY = 'analytics';

export interface RangeParams {
  preset?: RangePreset;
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

export function useVerticalAnalytics(
  orgId: string | null,
  range: RangeParams,
  vertical?: AnalyticsVertical,
) {
  return useQuery({
    queryKey: [KEY, 'vertical', orgId, range, vertical],
    enabled: orgId !== null,
    queryFn: async (): Promise<AnalyticsReportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/analytics/vertical', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...rangeQuery(range),
              ...(vertical !== undefined ? { vertical } : {}),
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

export const analyticsQueryKeys = { analytics: KEY } as const;
