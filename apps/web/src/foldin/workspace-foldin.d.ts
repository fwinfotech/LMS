/**
 * Ambient type shim for the workspace (NovaFlow) fold-in barrel (D1). apps/web imports the real module
 * via a Vite/Vitest alias to `apps/novaflow-web/src/foldin.tsx`; this declaration is the ONLY thing
 * apps/web's tsc sees, so the sibling's source is never type-checked under apps/web's stricter config.
 */
declare module 'workspace-foldin' {
  import type { ReactNode } from 'react';

  /** Opaque runtime handle (real shape lives in novaflow-web; apps/web only passes it through). */
  export interface Runtime {
    readonly __workspaceRuntime: unique symbol;
  }

  export interface BridgePrincipal {
    accountId: string;
    token: string;
    workspaceId: string;
    role: string;
  }

  export function createRuntime(): Runtime;
  export function WorkspaceProviders(props: { runtime: Runtime; children: ReactNode }): ReactNode;
  export function applyPrincipal(runtime: Runtime, principal: BridgePrincipal | null): void;
}
