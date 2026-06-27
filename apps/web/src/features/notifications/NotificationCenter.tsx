import { Badge, type BadgeTone, Button, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { BellIcon } from '../../components/icons';
import {
  type NotificationView,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
} from '../../lib/api-hooks';

/** Coarse tone for the notification type chip — service/required types read as primary, the rest neutral. */
const TYPE_TONE: Record<string, BadgeTone> = {
  certificate_issued: 'success',
  grade_calculated: 'success',
  badge_awarded: 'success',
  learner_enrolled: 'primary',
  announcement_posted: 'primary',
  deadline_reminder: 'warn',
};

/** Humanize a snake_case notification type for the chip label. */
const typeLabel = (type: string): string =>
  type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const relativeTime = (iso: string): string => {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
};

/**
 * One notification row. Clicking it marks it read (a no-op server-side if already read). Unread rows
 * carry an accent rail + a visually-hidden "Unread" cue so the unread state is not colour-only (WCAG).
 */
const NotificationRow = ({
  item,
  onRead,
}: {
  item: NotificationView;
  onRead: (id: string) => void;
}): ReactNode => {
  const tone = TYPE_TONE[item.type] ?? 'primary';
  return (
    <button
      type="button"
      onClick={() => {
        if (!item.read) onRead(item.id);
      }}
      aria-label={`${item.read ? '' : 'Unread: '}${item.title}`}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        width: '100%',
        textAlign: 'left',
        padding: '12px 14px',
        borderRadius: 12,
        cursor: 'pointer',
        background: item.read ? 'var(--surface-2)' : 'var(--primary-weak)',
        border: '1px solid var(--border)',
        borderLeft: item.read ? '1px solid var(--border)' : '3px solid var(--primary)',
        color: 'inherit',
        fontFamily: 'var(--font-body)',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          marginTop: 6,
          borderRadius: 999,
          flexShrink: 0,
          background: item.read ? 'transparent' : 'var(--primary)',
        }}
      />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 700 }}>{item.title}</span>
          <Badge tone={tone}>{typeLabel(item.type)}</Badge>
        </div>
        {item.body.length > 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3, lineHeight: 1.4 }}>
            {item.body}
          </div>
        ) : null}
        <div style={{ fontSize: 11, color: 'var(--faint)', marginTop: 4 }}>
          {relativeTime(item.createdAt)}
        </div>
      </div>
    </button>
  );
};

/**
 * Notification center (021). Lists the recipient's notifications newest-first with the unread count,
 * mark-one-read (click a row) and mark-all-read. Honest empty/loading/error states. Server state lives
 * only in the query cache; read mutations invalidate the list + the bell's unread count.
 */
export const NotificationCenter = (): ReactNode => {
  const { data, isLoading, isError } = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  const items = data ?? [];
  const unread = items.filter((n) => !n.read).length;

  return (
    <div>
      <PageHeader
        eyebrow="Notifications"
        title="Notifications"
        actions={
          <>
            <Link
              to="/settings/notifications"
              style={{ textDecoration: 'none' }}
              aria-label="Notification preferences"
            >
              <Button variant="ghost">Preferences</Button>
            </Link>
            <Button
              variant="secondary"
              disabled={unread === 0}
              loading={markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              Mark all read
            </Button>
          </>
        }
      />

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
      {isError ? <p role="alert">Couldn’t load your notifications.</p> : null}

      {!isLoading && !isError && items.length === 0 ? (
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
              <BellIcon size={20} />
            </div>
            <p style={{ margin: 0, color: 'var(--muted)' }}>
              You’re all caught up — no notifications yet.
            </p>
          </div>
        </Card>
      ) : null}

      <div style={{ display: 'grid', gap: 8 }}>
        {items.map((n) => (
          <NotificationRow key={n.id} item={n} onRead={(id) => markRead.mutate(id)} />
        ))}
      </div>
    </div>
  );
};
