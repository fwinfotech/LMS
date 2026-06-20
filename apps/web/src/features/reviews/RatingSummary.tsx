import { VisuallyHidden } from '@repo/ui-web';
import { type ReactNode } from 'react';

import { type RatingAggregate, useCourseRating } from '../../lib/api-hooks';
import { StarRow } from './Stars';

/**
 * Course rating summary (FR-005/FR-017). Shows the star average + count when present; below the org
 * minimum the average is suppressed and only the count is shown. Screen readers hear the value via a
 * visually-hidden announcement.
 */
export const RatingSummaryView = ({ rating }: { rating: RatingAggregate }): ReactNode => {
  const { average, count } = rating;
  if (count === 0) {
    return <span style={{ color: 'var(--muted)', fontSize: 13 }}>No ratings yet</span>;
  }
  const label =
    average === null
      ? `${count} rating${count === 1 ? '' : 's'} (average not yet shown)`
      : `${average} out of 5 stars from ${count} rating${count === 1 ? '' : 's'}`;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
      {average !== null ? (
        <>
          <StarRow value={average} />
          <strong>{average.toFixed(1)}</strong>
        </>
      ) : null}
      <span style={{ color: 'var(--muted)' }}>
        ({count} rating{count === 1 ? '' : 's'})
      </span>
      <VisuallyHidden>{label}</VisuallyHidden>
    </span>
  );
};

/** Data-bound rating summary for a course card / detail header. */
export const RatingSummary = ({ courseId }: { courseId: string }): ReactNode => {
  const { data, isLoading } = useCourseRating(courseId);
  if (isLoading || !data) {
    return <span style={{ color: 'var(--muted)', fontSize: 13 }}>…</span>;
  }
  return <RatingSummaryView rating={data} />;
};
