import type { ReactNode } from 'react';

/**
 * Meetings pillar landing (integration workstream D). Live class sessions surface here in the unified
 * Lumen app; the full conferencing (VideoMeet) UI folds in over the next increments. While that lands, an
 * optional `VITE_MEETINGS_URL` links the existing standalone app so the pillar is already reachable.
 */
export const Meetings = (): ReactNode => {
  const url = import.meta.env.VITE_MEETINGS_URL as string | undefined;
  return (
    <section aria-labelledby="meetings-heading" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 id="meetings-heading">Meetings</h1>
      <p style={{ opacity: 0.8 }}>Your live class sessions and meetings will appear here in the unified Lumen app.</p>
      {url ? <a href={url}>Open the Meetings app ↗</a> : null}
    </section>
  );
};
