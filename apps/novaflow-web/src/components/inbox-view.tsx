import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications, useUnreadCount } from '../hooks/use-notifications';
import { theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

/**
 * 051 in-app inbox (US1, T025). A newest-first list of the requester's notifications: actor, summary,
 * time, the engine's "why fired" trace, a link to the source node, per-item mark-read, mark-all-read,
 * and an unread badge. On any failure it renders an inline banner (never blank-screens — Art. IX,
 * FR-026). All data comes from the shared api-client via the notification hooks (FR-025).
 */
export function InboxView({ onOpen }: { onOpen?: (sourceId: string) => void }) {
  const list = useNotifications();
  const unread = useUnreadCount();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  if (list.isLoading) return <Loading label="Loading notifications…" />;
  if (list.error) return <ErrorBanner error={list.error} />;
  const items = list.data ?? [];

  return (
    <div data-testid="inbox-view">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <strong>
          Notifications{' '}
          {(unread.data ?? 0) > 0 && (
            <span
              data-testid="inbox-unread-badge"
              style={{ background: theme.accent, color: theme.accentText, borderRadius: 10, padding: '0 8px', fontSize: 12 }}
            >
              {unread.data}
            </span>
          )}
        </strong>
        {items.length > 0 && (
          <button type="button" onClick={() => markAll.mutate()} style={{ fontSize: 12, cursor: 'pointer' }}>
            Mark all read
          </button>
        )}
      </div>

      {markRead.error && <ErrorBanner error={markRead.error} />}
      {markAll.error && <ErrorBanner error={markAll.error} />}

      {items.length === 0 ? (
        <Empty label="You’re all caught up" />
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {items.map((n) => (
            <li
              key={n.id}
              data-testid="inbox-item"
              style={{
                border: `1px solid ${theme.border}`,
                borderRadius: 6,
                padding: 8,
                background: n.status === 'read' ? theme.bg : theme.panel,
                color: theme.text,
                opacity: n.status === 'read' ? 0.7 : 1,
              }}
            >
              <div style={{ ...mono, color: theme.muted }}>
                {n.actorId ?? 'system'} · {n.created} · {n.status}
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>{n.summary}</div>
              {n.reasons.length > 0 && (
                <div data-testid="inbox-trace" style={{ ...mono, color: theme.muted, marginTop: 4 }}>
                  why: {n.reasons.join('; ')}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                {n.sourceId && (
                  <button type="button" style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => onOpen?.(n.sourceId!)}>
                    Open
                  </button>
                )}
                {n.status !== 'read' && (
                  <button
                    type="button"
                    style={{ fontSize: 12, cursor: 'pointer' }}
                    onClick={() => markRead.mutate(n.id)}
                  >
                    Mark read
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
