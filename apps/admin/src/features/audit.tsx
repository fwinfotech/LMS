import { Badge, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { useAuditLog, useAuditVerify } from '../lib/api-hooks';

/** Audit & compliance (031): redacted (no-PII) trail + tamper-evidence verification badge. */
export const AuditCompliance = (): ReactNode => {
  const log = useAuditLog();
  const verify = useAuditVerify();

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader eyebrow="Compliance" title="Audit" />
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, flex: 1, fontFamily: 'var(--font-display)' }}>Audit trail</h2>
          {verify.data && (
            <Badge tone={verify.data.valid ? 'success' : 'danger'}>
              {verify.data.valid ? `Chain verified · ${verify.data.count}` : 'Chain INVALID'}
            </Badge>
          )}
        </div>
        <p style={{ color: 'var(--muted)', fontSize: 13 }}>
          Personal data is never shown — only the action, actor, and target.
        </p>
        {log.isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
              <th style={{ padding: '6px 8px' }}>When</th>
              <th style={{ padding: '6px 8px' }}>Action</th>
              <th style={{ padding: '6px 8px' }}>Resource</th>
            </tr>
          </thead>
          <tbody>
            {(log.data ?? []).map((e) => (
              <tr key={e.id} style={{ borderTop: '1px solid var(--border, rgba(127,127,127,.2))' }}>
                <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                  {new Date(e.createdAt).toLocaleString()}
                </td>
                <td style={{ padding: '6px 8px', fontFamily: 'var(--font-mono)' }}>{e.action}</td>
                <td style={{ padding: '6px 8px' }}>
                  {e.resource ?? '—'}
                  {e.resourceId !== null && ` · ${e.resourceId.slice(0, 8)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!log.isLoading && (log.data ?? []).length === 0 && (
          <p style={{ color: 'var(--muted)' }}>No audit entries.</p>
        )}
      </Card>
    </div>
  );
};
