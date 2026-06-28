/**
 * Ambient type shim for the workspace (NovaFlow) SCREEN barrel. apps/web imports the real AppShell via
 * the `workspace-screens` Vite/Vitest alias; this declaration is all apps/web's tsc sees, so the sibling
 * source (tiptap / yjs / dnd-kit / react-intl …) is never compiled under apps/web's stricter config.
 */
declare module 'workspace-screens' {
  import type { ComponentType } from 'react';

  /** The full NovaFlow app shell (nav + internal view routing). Mounted as the /workspace sub-app. */
  export const WorkspaceShell: ComponentType;
}
