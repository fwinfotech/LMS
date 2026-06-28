/**
 * Fold-in barrel (integration workstream D1). Exposes the NovaFlow (Workspace) app's runtime +
 * providers so the unified Lumen shell (apps/web) can drive workspace screens with the LMS principal
 * instead of the standalone NovaFlow sign-in.
 *
 * Type-checked HERE under novaflow-web's own tsconfig; apps/web consumes it through a Vite alias + an
 * ambient module shim ('workspace-foldin'), so apps/web's stricter tsc never compiles this source.
 */
import type { ReactNode } from 'react';

import { AppIntlProvider } from './i18n/intl-provider';
import { createRuntime, type Runtime } from './lib/runtime';
import { RuntimeProvider } from './lib/runtime-context';
import { ThemeProvider } from './theme/theme-provider';
import { LiveRegionProvider } from './ui/live-region';

export { createRuntime };
export type { Runtime };

/** The exact NovaFlow provider stack (runtime → theme → i18n → live-region) folded into the Lumen shell. */
export function WorkspaceProviders({
  runtime,
  children,
}: {
  runtime: Runtime;
  children: ReactNode;
}): ReactNode {
  return (
    <RuntimeProvider runtime={runtime}>
      <ThemeProvider>
        <AppIntlProvider>
          <LiveRegionProvider>{children}</LiveRegionProvider>
        </AppIntlProvider>
      </ThemeProvider>
    </RuntimeProvider>
  );
}

export interface BridgePrincipal {
  accountId: string;
  token: string;
  workspaceId: string;
  role: string;
}

/**
 * Seed / replace the runtime's session from the LMS principal. The token rides every request as the
 * bearer; the 084 workspace LMS bridge resolves it server-side to the linked workspace account + role.
 * Passing null signs the workspace session out, which purges the query cache (WORKSPACE-PURGE) so one
 * principal's data can never render under another.
 */
export function applyPrincipal(runtime: Runtime, principal: BridgePrincipal | null): void {
  const store = runtime.sessionStore.getState();
  if (principal === null) {
    store.signOut();
    return;
  }
  store.signIn({
    accountId: principal.accountId,
    workspaceId: principal.workspaceId,
    role: principal.role,
    token: principal.token,
  });
}
