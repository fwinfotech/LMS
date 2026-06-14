import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Feature 009 — the audit & evidence data layer over `@repo/api-client` ONLY
 * (Article XIX). The cross-feature explorer (cursor-paged infinite query,
 * filterable), a session timeline, the filtered evidence-pack export, and the
 * redacted support view (`view=support` removes fields server-side). Mirrors
 * apps/admin's use-audit. `audit:read` gates every read; tenant isolation +
 * redaction are server-enforced (foreign org → 404; missing permission → 403;
 * the client never reveals what the server did not send).
 */

export type AuditEventView = components['schemas']['AuditEventViewDto'];
export type AuditExport = components['schemas']['AuditExportResponseDto'];
export type SessionTimeline =
  components['schemas']['SessionTimelineResponseDto'];
export type EvidencePack = components['schemas']['EvidencePackResponseDto'];
export type AuditActorView = components['schemas']['AuditActorViewDto'];

export interface AuditFilters {
  action?: string;
  actorAccountId?: string;
  actorGuestId?: string;
  sessionRef?: string;
  meetingRef?: string;
  from?: string;
  to?: string;
  view?: 'support';
}

function toQuery(filters: AuditFilters): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  if (filters.action !== undefined && filters.action !== '') {
    q['action'] = [filters.action];
  }
  if (filters.actorAccountId) q['actorAccountId'] = filters.actorAccountId;
  if (filters.actorGuestId) q['actorGuestId'] = filters.actorGuestId;
  if (filters.sessionRef) q['sessionRef'] = filters.sessionRef;
  if (filters.meetingRef) q['meetingRef'] = filters.meetingRef;
  if (filters.from) q['from'] = filters.from;
  if (filters.to) q['to'] = filters.to;
  if (filters.view) q['view'] = filters.view;
  return q;
}

/** The cross-feature explorer (infinite query, cursor pagination). */
export function useAuditEvents(
  orgId: string | null,
  filters: AuditFilters,
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: ['audit-events', orgId, filters],
    enabled: (options.enabled ?? true) && orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/audit/events', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...toQuery(filters),
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** A session's chronological timeline (cursor-paged). */
export function useSessionTimeline(
  orgId: string | null,
  sessionRef: string | null,
  view?: 'support',
) {
  return useInfiniteQuery({
    queryKey: ['audit-timeline', orgId, sessionRef, view],
    enabled: orgId !== null && sessionRef !== null && sessionRef !== '',
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/audit/sessions/{sessionRef}/timeline',
          {
            params: {
              path: { orgId: orgId ?? '', sessionRef: sessionRef ?? '' },
              query: {
                ...(view !== undefined ? { view } : {}),
                ...(pageParam === undefined ? {} : { cursor: pageParam }),
              },
            },
          },
        ),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** The filtered export (gated; returns the JSON attachment body). */
export function useAuditExport(
  orgId: string | null,
  filters: AuditFilters,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: ['audit-export', orgId, filters],
    enabled: (options.enabled ?? false) && orgId !== null,
    queryFn: async (): Promise<AuditExport> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/audit/events/export', {
          params: { path: { orgId: orgId ?? '' }, query: toQuery(filters) },
        }),
      ),
  });
}

/** The one-click session evidence pack (gated). */
export function useEvidencePack(
  orgId: string | null,
  sessionRef: string | null,
  options: { enabled?: boolean; view?: 'support' } = {},
) {
  return useQuery({
    queryKey: ['audit-evidence-pack', orgId, sessionRef, options.view],
    enabled:
      (options.enabled ?? false) &&
      orgId !== null &&
      sessionRef !== null &&
      sessionRef !== '',
    queryFn: async (): Promise<EvidencePack> =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/audit/sessions/{sessionRef}/evidence-pack',
          {
            params: {
              path: { orgId: orgId ?? '', sessionRef: sessionRef ?? '' },
              query: options.view !== undefined ? { view: options.view } : {},
            },
          },
        ),
      ),
  });
}

/** The display name for an audit actor (member / guest / system). */
export function actorDisplayName(actor: AuditActorView): string | null {
  return actor.displayName ?? null;
}
