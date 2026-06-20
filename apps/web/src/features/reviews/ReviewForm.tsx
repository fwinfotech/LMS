import { Button } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';

import { useSubmitReview } from '../../lib/api-hooks';
import { StarInput } from './Stars';

/**
 * Learner review form (FR-001/FR-002) — 1..5 star input + optional comment. Submitting upserts the
 * single review; the mutation invalidates the rating + list query keys (FR-004).
 */
export const ReviewForm = ({
  courseId,
  initialStars = 0,
  initialComment = '',
}: {
  courseId: string;
  initialStars?: number;
  initialComment?: string;
}): ReactNode => {
  const [stars, setStars] = useState(initialStars);
  const [comment, setComment] = useState(initialComment);
  const submit = useSubmitReview(courseId);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (stars < 1 || stars > 5) return;
    const trimmed = comment.trim();
    submit.mutate(trimmed === '' ? { stars } : { stars, comment: trimmed });
  };

  return (
    <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <label style={{ fontSize: 13, fontWeight: 600 }}>Your rating</label>
      <StarInput value={stars} onChange={setStars} label="Your rating, 1 to 5 stars" />
      <textarea
        aria-label="Your review"
        placeholder="Share what you thought (optional)"
        value={comment}
        maxLength={5000}
        onChange={(e) => setComment(e.target.value)}
        rows={4}
        style={{
          width: '100%',
          padding: 10,
          borderRadius: 10,
          border: '1px solid var(--border)',
          background: 'var(--surface)',
          color: 'var(--text)',
          fontFamily: 'var(--font-body)',
        }}
      />
      <div>
        <Button type="submit" disabled={stars < 1 || submit.isPending} loading={submit.isPending}>
          {initialStars > 0 ? 'Update review' : 'Submit review'}
        </Button>
      </div>
      {submit.isError ? (
        <p role="alert" style={{ color: 'var(--danger)', fontSize: 13 }}>
          {submit.error instanceof Error ? submit.error.message : 'Could not submit your review.'}
        </p>
      ) : null}
    </form>
  );
};
