import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Meetings pillar hub (integration workstream D). The full conferencing (VideoMeet) UI folds in over
 * the D-increments and is linked from here; D3 lands the self-service account pages. An optional
 * `VITE_MEETINGS_URL` still links the standalone app for anything not yet folded.
 */
export const Meetings = (): ReactNode => {
  const url = import.meta.env.VITE_MEETINGS_URL as string | undefined;
  return (
    <section
      aria-labelledby="meetings-heading"
      style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <h1 id="meetings-heading">Meetings</h1>
      <p style={{ opacity: 0.8 }}>
        Your live class sessions and meetings. VideoMeet surfaces fold in here as the integration
        lands.
      </p>
      <nav
        aria-label="Meetings sections"
        style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
      >
        <Link to="/meetings/meetings">Meetings &amp; scheduling →</Link>
        <Link to="/meetings/account/profile">Account settings →</Link>
      </nav>
      {url ? <a href={url}>Open the standalone Meetings app ↗</a> : null}
    </section>
  );
};
