import { usePresence, type UsePresenceOptions } from '../hooks/use-presence';
import { theme } from '../theme';
import { ErrorBanner } from './status';

/** Two-letter initials from an account id for the avatar chip. */
function initials(accountId: string): string {
  return accountId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '?';
}

/**
 * Avatar/name strip of the current viewers of the open node (052, US2). Driven by `use-presence`:
 * heartbeats on an interval, polls viewers, leaves on unmount. Expired viewers drop off on the next
 * refetch (server-clock expiry). An empty viewer list and a presence error both render a benign state
 * — the strip never blank-screens (Art. IX).
 */
export function PresenceBar({
  nodeId,
  options,
}: {
  nodeId: string | null;
  options?: UsePresenceOptions;
}) {
  const { data: viewers, isError, error } = usePresence(nodeId, options);

  if (isError) return <ErrorBanner error={error} />;

  const list = viewers ?? [];
  if (list.length === 0) {
    return (
      <div aria-label="Viewers" style={{ color: theme.muted, fontSize: 11, padding: '4px 8px' }}>
        No one else viewing
      </div>
    );
  }

  return (
    <div aria-label="Viewers" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px' }}>
      {list.map((v) => (
        <span
          key={v.accountId}
          title={v.accountId}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 24,
            height: 24,
            borderRadius: '50%',
            background: theme.accent,
            color: theme.accentText,
            fontSize: 10,
            fontWeight: 600,
          }}
        >
          {initials(v.accountId)}
        </span>
      ))}
    </div>
  );
}
