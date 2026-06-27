import { Badge } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { CompassIcon } from '../../components/icons';

/** The minimal program summary the browse list needs (composed from the learner's program surface). */
export interface ProgramSummary {
  id: string;
  title: string;
  courseCount: number;
  competencyCount: number;
  completed: boolean;
}

/**
 * A program tile for the browse grid: title, member-course count, competency count, and — when the
 * learner has earned the spanning credential — a "Completed" badge. Links to the program detail.
 */
export const ProgramCard = ({
  program,
  accent,
}: {
  program: ProgramSummary;
  accent: string;
}): ReactNode => (
  <Link
    to={`/programs/${program.id}`}
    style={{ textDecoration: 'none', color: 'inherit' }}
    aria-label={`Open program ${program.title}`}
  >
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 14,
        padding: 16,
        boxShadow: 'var(--shadow)',
        height: '100%',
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
          <CompassIcon size={19} />
        </div>
        <Badge tone="primary">Program</Badge>
        {program.completed ? (
          <span style={{ marginLeft: 'auto' }}>
            <Badge tone="success">Completed</Badge>
          </span>
        ) : null}
      </div>

      <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.3 }}>{program.title}</div>

      <div
        style={{
          display: 'flex',
          gap: 14,
          marginTop: 'auto',
          paddingTop: 12,
          fontSize: 12.5,
          color: 'var(--muted)',
        }}
      >
        <span>
          {program.courseCount} course{program.courseCount === 1 ? '' : 's'}
        </span>
        {program.competencyCount > 0 ? (
          <span>
            {program.competencyCount} competenc{program.competencyCount === 1 ? 'y' : 'ies'}
          </span>
        ) : null}
      </div>
    </div>
  </Link>
);
