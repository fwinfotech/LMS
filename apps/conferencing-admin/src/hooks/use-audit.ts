import type { components } from '@repo/conferencing-api-client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * Feature 009 — the single typed query layer for the admin audit surfaces over
 * `@repo/conferencing-api-client` (Article XIX). Tenant isolation + the `audit:read`
 * permission are enforced server-side (a foreign org → 404; a member lacking
 * `audit:read` → 403). Redaction is server-enforced — a support `view` only ever
 * removes fields; the client never reveals what the server did not send.
 */

export type AuditEventView = components['schemas']['AuditEventViewDto'];
export type AuditExport = components['schemas']['AuditExportResponseDto'];
export type SessionTimeline = components['schemas']['SessionTimelineResponseDto'];
export type ChainVerification = components['schemas']['AuditChainVerificationResultDto'];
export type EvidencePack = components['schemas']['EvidencePackResponseDto'];

export interface AuditFilters {
  action?: string;
  actorAccountId?: string;
  actorGuestId?: string;
  sessionRef?: string;
  meetingRef?: string;
  targetAccountId?: string;
  from?: string;
  to?: string;
  view?: 'support';
}

function toQuery(filters: AuditFilters): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  if (filters.action !== undefined && filters.action !== '') q['action'] = [filters.action];
  if (filters.actorAccountId) q['actorAccountId'] = filters.actorAccountId;
  if (filters.actorGuestId) q['actorGuestId'] = filters.actorGuestId;
  if (filters.sessionRef) q['sessionRef'] = filters.sessionRef;
  if (filters.meetingRef) q['meetingRef'] = filters.meetingRef;
  if (filters.targetAccountId) q['targetAccountId'] = filters.targetAccountId;
  if (filters.from) q['from'] = filters.from;
  if (filters.to) q['to'] = filters.to;
  if (filters.view) q['view'] = filters.view;
  return q;
}

/** The cross-feature explorer (infinite query, cursor pagination). */
export function useAuditEvents(orgId: string | null, filters: AuditFilters) {
  return useInfiniteQuery({
    queryKey: ['audit-events', orgId, filters],
    enabled: orgId !== null,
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

/** A session's chronological timeline. */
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
        await apiClient.GET('/orgs/{orgId}/audit/sessions/{sessionRef}/timeline', {
          params: {
            path: { orgId: orgId ?? '', sessionRef: sessionRef ?? '' },
            query: {
              ...(view !== undefined ? { view } : {}),
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** The chain-verification result for the org. */
export function useChainVerification(orgId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['audit-verify', orgId],
    enabled: (options.enabled ?? false) && orgId !== null,
    queryFn: async (): Promise<ChainVerification> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/audit/verify', {
          params: { path: { orgId: orgId ?? '' } },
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
      (options.enabled ?? false) && orgId !== null && sessionRef !== null && sessionRef !== '',
    queryFn: async (): Promise<EvidencePack> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/audit/sessions/{sessionRef}/evidence-pack', {
          params: {
            path: { orgId: orgId ?? '', sessionRef: sessionRef ?? '' },
            query: options.view !== undefined ? { view: options.view } : {},
          },
        }),
      ),
  });
}

/** Triggers a browser download of a JSON object as an attachment. */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
