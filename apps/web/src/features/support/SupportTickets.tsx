import { Badge, type BadgeTone, Button, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { LifeBuoyIcon } from '../../components/icons';
import {
  type MyTicketRow,
  TICKET_CATEGORIES,
  type TicketCategory,
  type TicketStatus,
  useMyTickets,
  useOpenTicket,
} from '../../lib/api-hooks';

const STATUS_TONE: Record<TicketStatus, BadgeTone> = {
  new: 'primary',
  open: 'primary',
  pending: 'warn',
  resolved: 'success',
  closed: 'danger',
};

const CATEGORY_LABELS: Record<TicketCategory, string> = {
  account: 'Account',
  billing: 'Billing',
  content: 'Content',
  technical: 'Technical',
  other: 'Other',
};

const TicketRow = ({ ticket }: { ticket: MyTicketRow }): ReactNode => (
  <Link to={`/support/${ticket.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '12px 14px',
        borderRadius: 12,
        background: 'var(--surface-2)',
        border: '1px solid var(--border)',
      }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{ fontSize: 13.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {ticket.subject}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--faint)', marginTop: 2 }}>
          {CATEGORY_LABELS[ticket.category]} · updated{' '}
          {new Date(ticket.lastActivityAt).toLocaleDateString()}
        </div>
      </div>
      <Badge tone={STATUS_TONE[ticket.status]}>{ticket.status}</Badge>
    </div>
  </Link>
);

/** New-ticket form (054 POST /support/tickets). Subject + description + closed-enum category. */
const NewTicketForm = ({ onDone }: { onDone: () => void }): ReactNode => {
  const open = useOpenTicket();
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<TicketCategory>('account');

  const canSubmit = subject.trim().length > 0 && description.trim().length > 0;

  const submit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!canSubmit) return;
    open.mutate(
      { subject: subject.trim(), description: description.trim(), category },
      {
        onSuccess: () => {
          setSubject('');
          setDescription('');
          setCategory('account');
          onDone();
        },
      },
    );
  };

  return (
    <Card>
      <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 12 }}>New support ticket</div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
        <label style={{ display: 'grid', gap: 4 }}>
          <span style={labelStyle}>Subject</span>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={200}
            placeholder="Brief summary"
            style={inputStyle}
          />
        </label>
        <label style={{ display: 'grid', gap: 4 }}>
          <span style={labelStyle}>Category</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as TicketCategory)}
            style={inputStyle}
          >
            {TICKET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 4 }}>
          <span style={labelStyle}>Description</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={10000}
            rows={4}
            placeholder="Tell us what’s happening…"
            style={{ ...inputStyle, resize: 'vertical', height: 'auto' }}
          />
        </label>
        {open.isError ? (
          <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--danger)' }}>
            Couldn’t submit your ticket. Please try again.
          </p>
        ) : null}
        <div style={{ display: 'flex', gap: 8 }}>
          <Button type="submit" disabled={!canSubmit} loading={open.isPending}>
            Submit ticket
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
};

/**
 * Support — "my tickets" (054 surface). A member sees ONLY their own tickets (GET /support/tickets/mine
 * is strictly requester-scoped server-side, FR-006/SC-003). Open a new ticket inline; each row links to
 * its thread.
 */
export const SupportTickets = (): ReactNode => {
  const { data, isLoading, isError } = useMyTickets();
  const [composing, setComposing] = useState(false);
  const tickets = data ?? [];

  return (
    <div>
      <PageHeader
        eyebrow="Support"
        title="My tickets"
        actions={
          !composing ? <Button onClick={() => setComposing(true)}>New ticket</Button> : undefined
        }
      />

      {composing ? (
        <div style={{ marginBottom: 14 }}>
          <NewTicketForm onDone={() => setComposing(false)} />
        </div>
      ) : null}

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
      {isError ? <p role="alert">Couldn’t load your tickets.</p> : null}

      {!isLoading && !isError && tickets.length === 0 ? (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: 'var(--primary)',
                display: 'grid',
                placeItems: 'center',
                color: '#fff',
                flexShrink: 0,
              }}
            >
              <LifeBuoyIcon size={20} />
            </div>
            <p style={{ margin: 0, color: 'var(--muted)' }}>
              You haven’t opened any support tickets yet. Need a hand?{' '}
              <button
                type="button"
                onClick={() => setComposing(true)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: 'var(--primary)',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Open a ticket
              </button>
              .
            </p>
          </div>
        </Card>
      ) : null}

      <div style={{ display: 'grid', gap: 8 }}>
        {tickets.map((t) => (
          <TicketRow key={t.id} ticket={t} />
        ))}
      </div>
    </div>
  );
};

const labelStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: 'var(--muted)',
};

const inputStyle: React.CSSProperties = {
  height: 40,
  padding: '0 12px',
  borderRadius: 11,
  border: '1px solid var(--border)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 13,
  fontFamily: 'var(--font-body)',
  outline: 'none',
};
