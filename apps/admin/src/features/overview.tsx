import { Card, StatTile } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { usePlatformHealth, useRoleDistribution } from '../lib/api-hooks';

/** Admin overview (031): org KPIs + platform-health operational signals at a glance. */
export const Overview = (): ReactNode => {
  const health = usePlatformHealth();
  const roles = useRoleDistribution();
  const roleEntries = Object.entries(roles.data ?? {});

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section>
        <h2 style={{ fontFamily: 'var(--font-display)' }}>Platform health</h2>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {health.isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
          {health.data &&
            Object.entries(health.data).map(([metric, value]) => (
              <StatTile key={metric} label={metric.replace(/_/g, ' ')} value={String(value)} />
            ))}
        </div>
      </section>

      <Card>
        <h2 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>People by role</h2>
        {roles.isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {roleEntries.map(([role, count]) => (
            <StatTile key={role} label={role.replace(/_/g, ' ')} value={String(count)} />
          ))}
          {!roles.isLoading && roleEntries.length === 0 && (
            <p style={{ color: 'var(--muted)' }}>No data.</p>
          )}
        </div>
      </Card>
    </div>
  );
};
