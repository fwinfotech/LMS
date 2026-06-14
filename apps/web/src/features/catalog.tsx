import { Badge, Button, Card } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';

import { useCatalog, useEnroll, useMyEnrollments } from '../lib/api-hooks';

/** Course discovery + enroll (030). Published courses from the catalog API, idempotent enroll. */
export const Catalog = (): ReactNode => {
  const [q, setQ] = useState('');
  const { data, isLoading } = useCatalog(q);
  const { data: mine } = useMyEnrollments();
  const enroll = useEnroll();
  const enrolledIds = new Set((mine?.items ?? []).map((e) => e.courseId));
  const courses = data?.items ?? [];

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <input
        aria-label="Search courses"
        placeholder="Search courses…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{
          padding: '10px 12px',
          borderRadius: 10,
          border: '1px solid var(--border, rgba(127,127,127,.3))',
          background: 'var(--bg)',
          color: 'var(--fg)',
        }}
      />
      {isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
      <div
        style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        }}
      >
        {courses.map((c) => {
          const enrolled = enrolledIds.has(c.id);
          return (
            <Card key={c.id}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h3 style={{ margin: 0, flex: 1, fontFamily: 'var(--font-display)' }}>{c.title}</h3>
                {enrolled && <Badge tone="success">Enrolled</Badge>}
              </div>
              <p style={{ color: 'var(--muted)', fontSize: 14 }}>{c.description}</p>
              <Button
                variant={enrolled ? 'ghost' : 'primary'}
                disabled={enrolled || enroll.isPending}
                onClick={() => enroll.mutate(c.id)}
              >
                {enrolled ? 'Enrolled' : 'Enroll'}
              </Button>
            </Card>
          );
        })}
      </div>
      {!isLoading && courses.length === 0 && (
        <p style={{ color: 'var(--muted)' }}>No courses found.</p>
      )}
    </div>
  );
};
