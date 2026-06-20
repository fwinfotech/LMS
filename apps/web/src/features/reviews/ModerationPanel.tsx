import { Button } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';

import {
  type ReviewListItem,
  useCourseReviews,
  useModerateReview,
  useRespondToReview,
} from '../../lib/api-hooks';
import { StarRow } from './Stars';

const RespondForm = ({ courseId, reviewId }: { courseId: string; reviewId: string }): ReactNode => {
  const [body, setBody] = useState('');
  const respond = useRespondToReview(courseId);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim() === '') return;
        respond.mutate({ reviewId, body: body.trim() });
      }}
      style={{ display: 'flex', gap: 6, marginTop: 6 }}
    >
      <input
        aria-label="Instructor response"
        value={body}
        maxLength={5000}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Respond publicly…"
        style={{
          flex: 1,
          padding: 6,
          borderRadius: 8,
          border: '1px solid var(--border)',
          background: 'var(--surface)',
          color: 'var(--text)',
        }}
      />
      <Button type="submit" disabled={respond.isPending}>
        Respond
      </Button>
    </form>
  );
};

const ModRow = ({ courseId, review }: { courseId: string; review: ReviewListItem }): ReactNode => {
  const moderate = useModerateReview(courseId);
  return (
    <article
      style={{
        padding: 12,
        borderRadius: 12,
        border: '1px solid var(--border)',
        background: 'var(--surface)',
      }}
    >
      <header style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <StarRow value={review.stars} />
        {review.state === 'hidden' ? (
          <span style={{ fontSize: 12, color: 'var(--danger)' }}>Hidden</span>
        ) : null}
      </header>
      {review.comment ? <p style={{ margin: '6px 0' }}>{review.comment}</p> : null}
      <div style={{ display: 'flex', gap: 8 }}>
        {review.state === 'visible' ? (
          <Button
            variant="danger"
            type="button"
            disabled={moderate.isPending}
            onClick={() => moderate.mutate({ reviewId: review.id, action: 'hide' })}
          >
            Hide
          </Button>
        ) : (
          <Button
            variant="secondary"
            type="button"
            disabled={moderate.isPending}
            onClick={() => moderate.mutate({ reviewId: review.id, action: 'restore' })}
          >
            Restore
          </Button>
        )}
      </div>
      {review.response === null ? (
        <RespondForm courseId={courseId} reviewId={review.id} />
      ) : (
        <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>Responded</p>
      )}
    </article>
  );
};

/**
 * Instructor / org-admin moderation panel (FR-009/FR-011). Lists all reviews including hidden ones,
 * with hide/restore and a single-response action per review.
 */
export const ModerationPanel = ({ courseId }: { courseId: string }): ReactNode => {
  const { data, isLoading } = useCourseReviews(courseId, true);
  if (isLoading) return <p style={{ color: 'var(--muted)' }}>Loading…</p>;
  const items = data?.items ?? [];
  if (items.length === 0) return <p style={{ color: 'var(--muted)' }}>No reviews to moderate.</p>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {items.map((r) => (
        <ModRow key={r.id} courseId={courseId} review={r} />
      ))}
    </div>
  );
};
