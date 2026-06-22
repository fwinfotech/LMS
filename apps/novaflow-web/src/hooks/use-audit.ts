import type { AuditFilters, AuditPage, ChainHead, VerifyResult } from '@repo/novaflow-api-client';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * Paged audit-ledger read (042 US2). Keyed by the ACTIVE workspace + filters + cursor so each tenant
 * caches separately and a workspace switch purges the cache (WORKSPACE-PURGE, Art. II) — a stale entry
 * can never bleed across tenants. The query's error is surfaced so the viewer renders a banner and
 * never blank-screens (Art. IX).
 */
export function useAuditPage(
  filters: AuditFilters = {},
  cursor?: string,
): UseQueryResult<AuditPage> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  return useQuery({
    queryKey: ['audit', workspaceId, filters, cursor ?? null],
    enabled: workspaceId !== null,
    queryFn: () => client.listAudit(filters, cursor),
  });
}

/** The chain head-hash + entry count for the trust page (042 US4, FR-018). */
export function useAuditHead(): UseQueryResult<ChainHead> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  return useQuery({
    queryKey: ['audit-head', workspaceId],
    enabled: workspaceId !== null,
    queryFn: () => client.auditHead(),
  });
}

/**
 * On-demand chain verification (042 US4, FR-017) — a mutation (button-triggered), not a background
 * query, so the trust page only recomputes when the user asks. Returns `{ ok }` or `{ ok:false,
 * brokenAt }`.
 */
export function useVerifyAudit(): UseMutationResult<VerifyResult, unknown, void> {
  const client = useClient();
  return useMutation({
    mutationFn: () => client.verifyAudit(),
  });
}
