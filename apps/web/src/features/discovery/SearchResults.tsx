import { Badge, Button } from '@repo/ui-web';
import { type ReactNode } from 'react';

import { BookIcon } from '../../components/icons';
import type { CatalogResult } from '../../lib/api-hooks';
import { StarRow } from '../reviews/Stars';

const ACCENTS = ['var(--primary)', 'var(--accent)', 'var(--success)', 'var(--warn)'];

/** Rating signal from 048 surfaced on a result card; suppressed average shows count only (FR-008). */
const RatingChip = ({
  avg,
  count,
}: {
  avg: number | null | undefined;
  count: number | undefined;
}): ReactNode => {
  if (count === undefined || count === 0) {
    return <span style={{ fontSize: 12, color: 'var(--faint)' }}>No ratings</span>;
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}>
      {avg !== null && avg !== undefined ? (
        <>
          <StarRow value={avg} />
          <strong>{avg.toFixed(1)}</strong>
        </>
      ) : null}
      <span style={{ color: 'var(--muted)' }}>
        ({count} rating{count === 1 ? '' : 's'})
      </span>
    </span>
  );
};

const ResultCard = ({
  course,
  accent,
  enrolled,
  enrolling,
  onEnroll,
}: {
  course: CatalogResult;
  accent: string;
  enrolled: boolean;
  enrolling: boolean;
  onEnroll: (id: string) => void;
}): ReactNode => (
  <div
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
      {course.priceBand !== undefined ? <Badge tone="primary">{course.priceBand}</Badge> : null}
      {enrolled ? (
        <span style={{ marginLeft: 'auto' }}>
          <Badge tone="success">Enrolled</Badge>
        </span>
      ) : null}
    </div>

    <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.3 }}>{course.title}</div>

    <div style={{ margin: '6px 0 4px' }}>
      <RatingChip avg={course.ratingAvg} count={course.ratingCount} />
    </div>

    <p
      style={{
        fontSize: 13,
        color: 'var(--muted)',
        lineHeight: 1.5,
        margin: '4px 0 12px',
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
      }}
    >
      {course.description}
    </p>

    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
      {course.level !== undefined ? <Badge tone="warn">{course.level}</Badge> : null}
      {course.category !== undefined ? <Badge tone="primary">{course.category}</Badge> : null}
    </div>

    <div style={{ marginTop: 'auto' }}>
      <Button
        variant={enrolled ? 'secondary' : 'primary'}
        disabled={enrolled || enrolling}
        onClick={() => onEnroll(course.id)}
        style={{ width: '100%' }}
      >
        {enrolled ? 'Enrolled' : 'Enroll'}
      </Button>
    </div>
  </div>
);

/**
 * 047 ranked results grid. Server order is preserved (relevance ranking + rating boost). Honest states:
 * a skeleton hint while loading, an explicit error row, and a distinct empty state that echoes the active
 * query/filters. Pure/presentational — the parent owns the query and enroll mutation.
 */
export const SearchResults = ({
  results,
  total,
  isLoading,
  isError,
  hasFilters,
  query,
  enrolledIds,
  enrollingId,
  onEnroll,
  onRetry,
}: {
  results: CatalogResult[];
  total: number;
  isLoading: boolean;
  isError: boolean;
  hasFilters: boolean;
  query: string;
  enrolledIds: Set<string>;
  enrollingId: string | null;
  onEnroll: (id: string) => void;
  onRetry: () => void;
}): ReactNode => {
  if (isError) {
    return (
      <div
        role="alert"
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--danger)',
          borderRadius: 14,
          padding: 24,
          textAlign: 'center',
          color: 'var(--text)',
          boxShadow: 'var(--shadow)',
        }}
      >
        <p style={{ margin: '0 0 12px', color: 'var(--muted)' }}>
          Something went wrong loading the catalog.
        </p>
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  if (isLoading) {
    return (
      <p role="status" style={{ color: 'var(--muted)' }}>
        Loading courses…
      </p>
    );
  }

  if (results.length === 0) {
    const refined = query.length > 0 || hasFilters;
    return (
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
        {refined
          ? query.length > 0
            ? `No courses match “${query}”. Try fewer filters or a different search.`
            : 'No courses match these filters. Try clearing some.'
          : 'No published courses yet.'}
      </div>
    );
  }

  return (
    <div>
      <p style={{ fontSize: 12.5, color: 'var(--faint)', margin: '0 0 12px' }}>
        {total} result{total === 1 ? '' : 's'}
      </p>
      <div
        style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        }}
      >
        {results.map((c, i) => (
          <ResultCard
            key={c.id}
            course={c}
            accent={ACCENTS[i % ACCENTS.length] as string}
            enrolled={enrolledIds.has(c.id)}
            enrolling={enrollingId === c.id}
            onEnroll={onEnroll}
          />
        ))}
      </div>
    </div>
  );
};
