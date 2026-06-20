import { type ReactNode } from 'react';

import { type ReviewListItem, useCourseReviews } from '../../lib/api-hooks';
import { ReportReviewButton } from './ReportReviewButton';
import { StarRow } from './Stars';

const fmt = (iso: string): string => new Date(iso).toLocaleDateString();

/** One review card: rating, comment, author, time, edited flag, and any instructor response. */
export const ReviewCard = ({ review }: { review: ReviewListItem }): ReactNode => (
  <article
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      padding: 14,
      borderRadius: 12,
      border: '1px solid var(--border)',
      background: 'var(--surface)',
      opacity: review.state === 'hidden' ? 0.6 : 1,
    }}
  >
    <header style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <StarRow value={review.stars} />
      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{fmt(review.createdAt)}</span>
      {review.editedAt ? (
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>(edited)</span>
      ) : null}
      {review.state === 'hidden' ? (
        <span style={{ fontSize: 12, color: 'var(--danger)' }}>Hidden</span>
      ) : null}
    </header>
    {review.comment ? <p style={{ margin: 0 }}>{review.comment}</p> : null}
    {review.response ? (
      <div
        style={{
          marginTop: 4,
          padding: 10,
          borderRadius: 10,
          background: 'var(--bg)',
          borderLeft: '3px solid var(--primary)',
        }}
      >
        <strong style={{ fontSize: 12 }}>Instructor response</strong>
        <p style={{ margin: '4px 0 0' }}>{review.response.body}</p>
      </div>
    ) : null}
    <footer>
      <ReportReviewButton reviewId={review.id} />
    </footer>
  </article>
);

/** Paged, most-recent-first list of a course's visible reviews (FR-007). */
export const ReviewList = ({ courseId }: { courseId: string }): ReactNode => {
  const { data, isLoading } = useCourseReviews(courseId);
  if (isLoading) return <p style={{ color: 'var(--muted)' }}>Loading reviews…</p>;
  const items = data?.items ?? [];
  if (items.length === 0) {
    return <p style={{ color: 'var(--muted)' }}>No reviews yet.</p>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {items.map((r) => (
        <ReviewCard key={r.id} review={r} />
      ))}
    </div>
  );
};
