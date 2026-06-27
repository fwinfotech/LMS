import type { ReactNode } from 'react';

/**
 * Workspace pillar landing (integration workstream D). NovaFlow boards/tasks surface here in the unified
 * Lumen app; the full workspace UI folds in over the next increments. While that lands, an optional
 * `VITE_WORKSPACE_URL` links the existing standalone app so the pillar is already reachable.
 */
export const Workspace = (): ReactNode => {
  const url = import.meta.env.VITE_WORKSPACE_URL as string | undefined;
  return (
    <section aria-labelledby="workspace-heading" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 id="workspace-heading">Workspace</h1>
      <p style={{ opacity: 0.8 }}>Your NovaFlow boards, tasks, and docs will appear here in the unified Lumen app.</p>
      {url ? <a href={url}>Open the Workspace app ↗</a> : null}
    </section>
  );
};
