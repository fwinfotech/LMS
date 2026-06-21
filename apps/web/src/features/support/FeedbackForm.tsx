import { Button, Card } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useState } from 'react';

import { FEEDBACK_KINDS, type FeedbackKind, useSubmitFeedback } from '../../lib/api-hooks';

const KIND_LABELS: Record<FeedbackKind, string> = {
  suggestion: 'Suggestion',
  praise: 'Praise',
  complaint: 'Complaint',
};

/**
 * Feedback submission entry (054 POST /feedback). Fire-and-forget for any signed-in member — a closed
 * `kind` enum + free-text message. On success it shows a thank-you; never appears in the ticket queue.
 */
export const FeedbackForm = (): ReactNode => {
  const submit = useSubmitFeedback();
  const [kind, setKind] = useState<FeedbackKind>('suggestion');
  const [message, setMessage] = useState('');

  const canSubmit = message.trim().length > 0;

  const onSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!canSubmit) return;
    submit.mutate({ kind, message: message.trim() }, { onSuccess: () => setMessage('') });
  };

  return (
    <Card>
      <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>Share feedback</div>
      {submit.isSuccess ? (
        <p style={{ fontSize: 12.5, color: 'var(--success)', margin: 0 }} role="status">
          Thanks — your feedback was sent.
        </p>
      ) : (
        <form onSubmit={onSubmit} style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            {FEEDBACK_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                aria-pressed={kind === k}
                style={{
                  flex: 1,
                  padding: '7px 0',
                  borderRadius: 9,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: '1px solid var(--border)',
                  background: kind === k ? 'var(--primary)' : 'var(--surface)',
                  color: kind === k ? 'var(--on-primary)' : 'var(--muted)',
                }}
              >
                {KIND_LABELS[k]}
              </button>
            ))}
          </div>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={5000}
            rows={3}
            aria-label="Feedback message"
            placeholder="Tell us what you think…"
            style={{
              padding: '10px 12px',
              borderRadius: 11,
              border: '1px solid var(--border)',
              background: 'var(--surface)',
              color: 'var(--text)',
              fontSize: 13,
              fontFamily: 'var(--font-body)',
              resize: 'vertical',
              outline: 'none',
            }}
          />
          {submit.isError ? (
            <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--danger)' }}>
              Couldn’t send your feedback. Please try again.
            </p>
          ) : null}
          <Button type="submit" disabled={!canSubmit} loading={submit.isPending}>
            Send feedback
          </Button>
        </form>
      )}
    </Card>
  );
};
