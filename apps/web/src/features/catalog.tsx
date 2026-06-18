import { Badge, Button, PageHeader, SearchField } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';

import { BookIcon } from '../components/icons';
import { useCatalog, useEnroll, useMyEnrollments } from '../lib/api-hooks';

const ACCENTS = ['var(--primary)', 'var(--accent)', 'var(--success)', 'var(--warn)'];

/** Course discovery + enroll (035) — pixel-perfect tiles over the catalog API, idempotent enroll. */
export const Catalog = (): ReactNode => {
  const [q, setQ] = useState('');
  const { data, isLoading } = useCatalog(q);
  const { data: mine } = useMyEnrollments();
  const enroll = useEnroll();
  const enrolledIds = new Set((mine?.items ?? []).map((e) => e.courseId));
  const courses = data?.items ?? [];

  return (
    <div>
      <PageHeader
        eyebrow="Discover"
        title="Catalog"
        actions={<SearchField placeholder="Search courses…" value={q} onValueChange={setQ} />}
      />

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}

      <div
        style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        }}
      >
        {courses.map((c, i) => {
          const enrolled = enrolledIds.has(c.id);
          const accent = ACCENTS[i % ACCENTS.length]!;
          return (
            <div
              key={c.id}
              style={{
                display: 'flex',
                flexDirection: 'column',
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                borderRadius: 14,
                padding: 16,
                boxShadow: 'var(--shadow)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 12 }}>
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    background: accent,
                    display: 'grid',
                    placeItems: 'center',
                    color: '#fff',
                    flexShrink: 0,
                  }}
                >
                  <BookIcon size={19} />
                </div>
                <span
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--faint)' }}
                >
                  {c.id.slice(0, 8)}
                </span>
                {enrolled ? (
                  <span style={{ marginLeft: 'auto' }}>
                    <Badge tone="success">Enrolled</Badge>
                  </span>
                ) : null}
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.3 }}>{c.title}</div>
              <p
                style={{
                  fontSize: 13,
                  color: 'var(--muted)',
                  lineHeight: 1.5,
                  margin: '6px 0 14px',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {c.description}
              </p>
              <div style={{ marginTop: 'auto' }}>
                <Button
                  variant={enrolled ? 'secondary' : 'primary'}
                  disabled={enrolled || enroll.isPending}
                  onClick={() => enroll.mutate(c.id)}
                  style={{ width: '100%' }}
                >
                  {enrolled ? 'Enrolled' : 'Enroll'}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {!isLoading && courses.length === 0 ? (
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 14,
            padding: 24,
            textAlign: 'center',
            color: 'var(--muted)',
            boxShadow: 'var(--shadow)',
          }}
        >
          {q.length > 0 ? `No courses match “${q}”.` : 'No published courses yet.'}
        </div>
      ) : null}
    </div>
  );
};
