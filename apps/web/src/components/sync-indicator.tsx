import { useSyncStatus } from '../hooks/use-sync';
import { theme } from '../theme';

/** Header pill showing connectivity + queued offline writes. */
export function SyncIndicator() {
  const { online, pending } = useSyncStatus();
  const color = !online ? theme.danger : pending > 0 ? theme.warning : theme.success;
  const label = !online ? 'Offline' : pending > 0 ? `Syncing ${pending}` : 'Synced';

  return (
    <span role="status" aria-label={`sync: ${label}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: theme.muted }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, display: 'inline-block' }} />
      {label}
    </span>
  );
}
