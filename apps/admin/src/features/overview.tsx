import { Card, Donut, type DonutSegment, PageHeader, Sparkline, StatTile } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { useEnrollmentTrends, usePlatformHealth, useRoleDistribution } from '../lib/api-hooks';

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
  const trends = useEnrollmentTrends();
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
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
            <span style={{ fontSize: 13.5, fontWeight: 800 }}>Enrollment trend</span>
            <span
              style={{ marginLeft: 'auto', fontSize: 11.5, fontWeight: 700, color: 'var(--muted)' }}
            >
              last {trends.data?.length ?? 0} days
            </span>
          </div>
          {trends.isLoading ? (
            <p style={{ color: 'var(--muted)' }}>Loading…</p>
          ) : (
            <Sparkline values={(trends.data ?? []).map((p) => p.enrollments)} />
          )}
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
