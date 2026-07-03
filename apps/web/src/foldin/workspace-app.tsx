import type { ReactNode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { WorkspaceShell } from 'workspace-screens';

/**
 * The folded NovaFlow workspace (D8), mounted under /workspace/* (authed, via the WorkspaceBridge which
 * seeds the NovaFlow runtime from the LMS principal). The whole NovaFlow AppShell — its sidebar nav and
 * internal <Routes> for every view — runs inside a nested <BrowserRouter basename="/workspace">, so the
 * shell's own absolute links (/myday, /board, /docs, …) resolve under the /workspace prefix without
 * editing the shared NovaFlow components. This single mount delivers the D8 basics (My Day / Board /
 * Table), the D9 views + admin, and the D10 collaborative DocEditor UI.
 *
 * E2E-flagged: live workspace data (token -> workspace resolution via the 084 LMS bridge) and the D10
 * CRDT doc sync (Yjs over /v1/docs/*) require the running backend + endpoints and are not verifiable in
 * an unattended run.
 */
export const WorkspaceApp = (): ReactNode => (
  <BrowserRouter basename="/workspace">
    <WorkspaceShell />
  </BrowserRouter>
);
