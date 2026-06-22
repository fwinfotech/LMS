import { useMentionsInbox } from '../hooks/use-mentions-inbox';
import { theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

/**
 * "Everything I'm mentioned in" inbox (050 US2). A newest-first list of comments that mention the
 * requester (reverse traversal of `mentions` edges). Selecting an item invokes `onOpen` with the
 * source comment's target so the caller can open the inspector. Failures render inline (Art. IX).
 */
export function MentionsInbox({ onOpen }: { onOpen?: (targetId: string) => void }) {
  const inbox = useMentionsInbox();

  if (inbox.isLoading) return <Loading label="Loading mentions…" />;
  if (inbox.error) return <ErrorBanner error={inbox.error} />;
  const items = inbox.data ?? [];
  if (items.length === 0) return <Empty label="You haven’t been mentioned yet" />;

  return (
    <div data-testid="mentions-inbox">
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {items.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                border: `1px solid ${theme.border}`,
                borderRadius: 6,
                padding: 8,
                background: theme.panel,
                cursor: onOpen ? 'pointer' : 'default',
                color: theme.text,
              }}
              onClick={() => onOpen?.(c.targetId)}
            >
              <div style={{ ...mono, color: theme.muted }}>
                {c.authorId ?? 'unknown'} · {c.created}
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>{c.body}</div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
