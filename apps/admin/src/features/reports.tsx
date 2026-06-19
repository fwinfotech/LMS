import { Card, PageHeader, ProgressBar } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { useCompletionReport } from '../lib/api-hooks';

/** Reports (031): per-course completion/cohort table over the analytics API (replica-backed). */
export const Reports = (): ReactNode => {
  const { data, isLoading, isError } = useCompletionReport();
  const rows = data ?? [];

  return (
    <div>
      <PageHeader eyebrow="Analytics" title="Reports" />
      <Card>
        <h2 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>Course completion</h2>
        {isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        {isError && <p role="alert">Couldn’t load the report.</p>}
        <div style={{ display: 'grid', gap: 12 }}>
          {rows.map((r) => (
            <div key={r.courseId} style={{ display: 'grid', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                <span style={{ fontWeight: 600 }}>{r.title}</span>
                <span style={{ color: 'var(--muted)' }}>
                  {r.completed}/{r.enrolled} · {r.completionRate}%
                </span>
              </div>
              <ProgressBar value={r.completionRate} />
            </div>
          ))}
        </div>
        {!isLoading && rows.length === 0 && (
          <p style={{ color: 'var(--muted)' }}>No courses yet.</p>
        )}
      </Card>
    </div>
  );
};
