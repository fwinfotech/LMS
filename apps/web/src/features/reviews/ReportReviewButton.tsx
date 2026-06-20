import { Button } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';

import { useReportReview } from '../../lib/api-hooks';

/** Lets any member flag a review as objectionable (FR-008). */
export const ReportReviewButton = ({ reviewId }: { reviewId: string }): ReactNode => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const report = useReportReview();

  if (report.isSuccess) {
    return <span style={{ fontSize: 12, color: 'var(--muted)' }}>Reported — thank you</span>;
  }

  if (!open) {
    return (
      <Button variant="ghost" type="button" onClick={() => setOpen(true)}>
        Report
      </Button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim() === '') return;
        report.mutate({ reviewId, reason: reason.trim() });
      }}
      style={{ display: 'flex', gap: 6, alignItems: 'center' }}
    >
      <input
        aria-label="Reason for reporting"
        value={reason}
        maxLength={2000}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Why is this objectionable?"
        style={{
          padding: 6,
          borderRadius: 8,
          border: '1px solid var(--border)',
          background: 'var(--surface)',
          color: 'var(--text)',
        }}
      />
      <Button type="submit" variant="danger" disabled={report.isPending}>
        Send
      </Button>
    </form>
  );
};
