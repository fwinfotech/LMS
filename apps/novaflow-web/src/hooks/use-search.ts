import type { SearchResult } from '@repo/novaflow-api-client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { useClient, useSession } from '../lib/runtime-context';

/** Default debounce so each keypress doesn't fire a request (FR-017). */
const DEBOUNCE_MS = 200;

export interface UseSearchOptions {
  /** Override the debounce interval (tests pass 0 for synchronous behavior). */
  debounceMs?: number;
  limit?: number;
}

/**
 * Debounced, workspace-keyed search hook over `api-client.search` (FR-017/019/020). It:
 *  - debounces the term so typing fast issues one request, not one per keystroke;
 *  - short-circuits an empty / whitespace-only term to NO request and an empty result (FR-019);
 *  - keys the query by the ACTIVE workspace so a workspace switch purges prior results and never
 *    shows stale cross-workspace hits (FR-019, WORKSPACE-PURGE);
 *  - surfaces the error state (the query's `error`/`isError`) so the UI can render a banner and never
 *    blank-screen (FR-020).
 *
 * Both the search box and the command palette consume THIS hook so ranking/scoping is identical
 * across surfaces (FR-023).
 */
export function useSearch(term: string, opts: UseSearchOptions = {}): UseQueryResult<SearchResult> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const debounceMs = opts.debounceMs ?? DEBOUNCE_MS;

  const trimmed = term.trim();
  const [debounced, setDebounced] = useState(trimmed);

  useEffect(() => {
    if (debounceMs <= 0) {
      setDebounced(trimmed);
      return;
    }
    const handle = setTimeout(() => setDebounced(trimmed), debounceMs);
    return () => clearTimeout(handle);
  }, [trimmed, debounceMs]);

  const enabled = workspaceId !== null && debounced.length > 0;

  return useQuery({
    // Workspace in the key: switching workspace yields a different key, so the displayed results swap
    // and a query-cache clear on switch (WORKSPACE-PURGE) removes the prior tenant's results.
    queryKey: ['search', workspaceId, debounced, opts.limit ?? null],
    enabled,
    // When disabled (empty term), surface an explicit empty result rather than `undefined` so the UI
    // renders an empty state instead of a stale list (FR-019).
    placeholderData: enabled ? undefined : { hits: [], total: 0, limit: opts.limit ?? 20, offset: 0 },
    queryFn: () => client.search(debounced, opts.limit !== undefined ? { limit: opts.limit } : undefined),
  });
}
