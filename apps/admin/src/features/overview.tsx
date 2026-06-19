import { Card, Donut, type DonutSegment, PageHeader, StatTile } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { usePlatformHealth, useRoleDistribution } from '../lib/api-hooks';

const ROLE_COLORS = [
  'var(--primary)',
  'var(--accent)',
  'var(--success)',
  'var(--warn)',
  'var(--danger)',
];

/** Admin overview (037) — pixel-perfect: platform-health KPIs + role-distribution donut over the
 *  analytics API. */
export const Overview = (): ReactNode => {
  const health = usePlatformHealth();
  const roles = useRoleDistribution();
  const roleEntries = Object.entries(roles.data ?? {});
  const segments: DonutSegment[] = roleEntries.map(([role, count], i) => ({
    label: role.replace(/_/g, ' '),
    value: count,
    color: ROLE_COLORS[i % ROLE_COLORS.length]!,
  }));

  return (
    <div>
      <PageHeader eyebrow="Platform" title="Overview" />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        {health.isLoading ? <StatTile label="Loading" value="…" /> : null}
        {Object.entries(health.data ?? {}).map(([metric, value]) => (
          <StatTile key={metric} label={metric.replace(/_/g, ' ')} value={String(value)} />
        ))}
        {!health.isLoading && Object.keys(health.data ?? {}).length === 0 ? (
          <StatTile label="Platform health" value="—" sub="No signals yet" />
        ) : null}
      </div>

      <div
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.5fr) minmax(0,1fr)', gap: 14 }}
      >
        <Card>
          <div style={{ fontSize: 13.5, fontWeight: 800, marginBottom: 12 }}>Platform health</div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12.5,
              color: 'var(--muted)',
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: 'var(--success)',
                animation: 'pulse 1.6s ease-in-out infinite',
              }}
            />
            Operational signals from the analytics service.
          </div>
        </Card>

        <Card>
          <div style={{ fontSize: 13.5, fontWeight: 800, marginBottom: 10 }}>Role distribution</div>
          {roles.isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
          {!roles.isLoading && segments.length === 0 ? (
            <p style={{ color: 'var(--muted)', fontSize: 13 }}>No members yet.</p>
          ) : null}
          {segments.length > 0 ? <Donut segments={segments} /> : null}
        </Card>
      </div>
    </div>
  );
};
