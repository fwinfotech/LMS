import { Badge, type BadgeTone, Button, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import {
  type TicketReply,
  type TicketStatus,
  useReplyToTicket,
  useTicketThread,
} from '../../lib/api-hooks';

const STATUS_TONE: Record<TicketStatus, BadgeTone> = {
  new: 'primary',
  open: 'primary',
  pending: 'warn',
  resolved: 'success',
  closed: 'danger',
};

/** One message in the thread — visually distinguishes a staff reply from the requester's own (FR-006). */
const ReplyBubble = ({ reply }: { reply: TicketReply }): ReactNode => {
  const isStaff = reply.authorRole === 'staff';
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: isStaff ? 'flex-start' : 'flex-end',
      }}
      data-author-role={reply.authorRole}
    >
      <div
        style={{
          maxWidth: '80%',
          padding: '10px 13px',
          borderRadius: 12,
          background: isStaff ? 'var(--surface-2)' : 'var(--primary-weak)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          style={{
            fontSize: 11,
            fontWeight: 700,
            color: isStaff ? 'var(--primary)' : 'var(--muted)',
            marginBottom: 3,
          }}
        >
          {isStaff ? 'Support' : 'You'}
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{reply.body}</div>
        <div style={{ fontSize: 10.5, color: 'var(--faint)', marginTop: 5 }}>
          {new Date(reply.createdAt).toLocaleString()}
        </div>
      </div>
    </div>
  );
};

/**
 * Ticket thread detail (054 GET /support/tickets/{id} + POST .../replies). A member may read/reply to
 * ONLY a ticket they opened — a 403 (`TicketForbiddenError`) surfaces the forbidden state rather than
 * another member's content (FR-006/SC-003). A requester reply on a resolved ticket re-opens it server-
 * side; the thread is invalidated to recompose status on read.
 */
export const TicketThread = (): ReactNode => {
  const { ticketId } = useParams<{ ticketId: string }>();
  const { data, isLoading, isError } = useTicketThread(ticketId ?? '');
  const reply = useReplyToTicket(ticketId ?? '');
  const [body, setBody] = useState('');

  const submit = (e: React.FormEvent): void => {
    e.preventDefault();
    const trimmed = body.trim();
    if (trimmed.length === 0) return;
    reply.mutate(trimmed, { onSuccess: () => setBody('') });
  };

  return (
    <div>
      <PageHeader
        eyebrow="Support"
        title={data?.ticket.subject ?? 'Ticket'}
        actions={
          <Link
            to="/support"
            style={{ textDecoration: 'none', color: 'var(--primary)', fontSize: 13 }}
          >
            ← My tickets
          </Link>
        }
      />

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}

      {isError ? (
        <Card>
          <p role="alert" style={{ margin: 0, color: 'var(--muted)' }}>
            You don’t have access to this ticket, or it no longer exists.{' '}
            <Link to="/support">Back to my tickets →</Link>
          </p>
        </Card>
      ) : null}

      {!isLoading && !isError && data !== undefined ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                Opened {new Date(data.ticket.openedAt).toLocaleDateString()} ·{' '}
                {data.ticket.category}
              </div>
              <Badge tone={STATUS_TONE[data.ticket.status]}>{data.ticket.status}</Badge>
            </div>
            <p style={{ fontSize: 13, lineHeight: 1.6, marginTop: 10, whiteSpace: 'pre-wrap' }}>
              {data.ticket.description}
            </p>
          </Card>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {data.replies.length === 0 ? (
              <p style={{ fontSize: 12.5, color: 'var(--faint)', textAlign: 'center' }}>
                No replies yet.
              </p>
            ) : (
              data.replies.map((r) => <ReplyBubble key={r.id} reply={r} />)
            )}
          </div>

          {data.ticket.status === 'closed' ? (
            <Card>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--faint)' }}>
                This ticket is closed.
              </p>
            </Card>
          ) : (
            <Card>
              <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  maxLength={10000}
                  rows={3}
                  placeholder="Write a reply…"
                  aria-label="Reply"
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
                {reply.isError ? (
                  <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--danger)' }}>
                    Couldn’t send your reply. Please try again.
                  </p>
                ) : null}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    type="submit"
                    disabled={body.trim().length === 0}
                    loading={reply.isPending}
                  >
                    Send reply
                  </Button>
                </div>
              </form>
            </Card>
          )}
        </div>
      ) : null}
    </div>
  );
};
