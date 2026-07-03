/**
 * Fold-in SCREEN barrel for the workspace (NovaFlow) app (integration workstream D8). Exposes the
 * complete NovaFlow AppShell — its own sidebar nav + internal <Routes> for every view (My Day, Board,
 * Table, Timeline, Calendar, Insights, Schedule, Docs, Activity, Mentions, Inbox, Conflicts, Members,
 * admin/billing/connectors/marketplace, …) — so the unified Lumen shell mounts the entire workspace
 * under /workspace/* in one move.
 *
 * Type-checked here under novaflow-web's own tsconfig; apps/web consumes it via the `workspace-screens`
 * Vite/Vitest alias + an ambient shim, so apps/web's stricter tsc never compiles this source.
 */
export { AppShell as WorkspaceShell } from './components/app-shell';
