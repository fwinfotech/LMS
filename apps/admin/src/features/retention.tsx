import { Badge, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { useRetentionPolicy } from '../lib/api-hooks';

/** Retention policy (031): per-class purge windows + the append-only stores that are never purged. */
export const Retention = (): ReactNode => {
  const { data, isLoading } = useRetentionPolicy();

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader eyebrow="Compliance" title="Retention" />
      <Card>
        <h2 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>Retention windows</h2>
        {isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
              <th style={{ padding: '6px 8px' }}>Data class</th>
              <th style={{ padding: '6px 8px' }}>Table</th>
              <th style={{ padding: '6px 8px' }}>Window (days)</th>
            </tr>
          </thead>
          <tbody>
            {(data?.purgeable ?? []).map((p) => (
              <tr
                key={p.table}
                style={{ borderTop: '1px solid var(--border, rgba(127,127,127,.2))' }}
              >
                <td style={{ padding: '6px 8px' }}>{p.dataClass}</td>
                <td style={{ padding: '6px 8px', fontFamily: 'var(--font-mono)' }}>{p.table}</td>
                <td style={{ padding: '6px 8px' }}>{p.windowDays}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card>
        <h3 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>Never purged</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(data?.neverPurged ?? []).map((t) => (
            <Badge key={t} tone="primary">
              {t}
            </Badge>
          ))}
        </div>
      </Card>
    </div>
  );
};
