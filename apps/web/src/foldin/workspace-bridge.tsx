import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { Outlet } from 'react-router-dom';
import { applyPrincipal, createRuntime, type Runtime, WorkspaceProviders } from 'workspace-foldin';

import { useAuth } from '../lib/auth';

/**
 * Workspace (NovaFlow) fold-in bridge (D1). Builds the NovaFlow runtime once and seeds its session from
 * the LMS principal so folded workspace screens authenticate as the SAME signed-in user — no standalone
 * NovaFlow sign-in. The LMS access token rides every workspace request as the bearer; the 084 workspace
 * LMS bridge resolves it server-side to the linked workspace account + membership role.
 *
 * Safety property BRIDGE-REFLECTS-PRINCIPAL: the workspace session ALWAYS reflects the CURRENT LMS
 * principal — re-seeded when the token changes, cleared on sign-out (which purges the query cache,
 * WORKSPACE-PURGE) so one principal's data can never render under another. The concrete workspace id +
 * server role are resolved by the workspace screens (D8); the bridge guarantees the identity is current.
 */
export const WorkspaceBridge = (): ReactNode => {
  const { session } = useAuth();
  const runtime = useMemo<Runtime>(() => createRuntime(), []);
  const token = session?.accessToken ?? null;
  const applied = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (token === applied.current) return;
    applied.current = token;
    if (session === null || token === null) {
      applyPrincipal(runtime, null);
      return;
    }
    applyPrincipal(runtime, {
      accountId: session.accountId,
      token,
      workspaceId: '',
      role: session.role,
    });
  }, [token, session, runtime]);

  return (
    <WorkspaceProviders runtime={runtime}>
      <Outlet />
    </WorkspaceProviders>
  );
};
