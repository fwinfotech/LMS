import { Card, StatTile } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useMyEnrollments } from '../lib/api-hooks';

/** Learner home (030): continue-learning list + at-a-glance stats over the enrollment API. */
export const Dashboard = (): ReactNode => {
  const { data, isLoading, isError } = useMyEnrollments();
  const enrollments = data?.items ?? [];
  const active = enrollments.filter((e) => e.status === 'active');

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <StatTile label="Active courses" value={String(active.length)} />
        <StatTile label="Enrollments" value={String(enrollments.length)} />
      </div>

      <Card>
        <h2 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>Continue learning</h2>
        {isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        {isError && <p role="alert">Couldn’t load your courses.</p>}
        {!isLoading && !isError && active.length === 0 && (
          <p style={{ color: 'var(--muted)' }}>
            No active courses yet. <Link to="/catalog">Browse the catalog →</Link>
          </p>
        )}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          {active.map((e) => (
            <li key={e.id}>
              <Link
                to={`/courses/${e.courseId}`}
                style={{
                  display: 'block',
                  padding: '10px 12px',
                  borderRadius: 10,
                  textDecoration: 'none',
                  color: 'var(--fg)',
                  background: 'var(--surface-2, rgba(127,127,127,.08))',
                }}
              >
                Course {e.courseId.slice(0, 8)} →
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
};
