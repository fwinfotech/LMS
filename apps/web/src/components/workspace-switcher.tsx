import { useState } from 'react';

import { useSession } from '../lib/runtime-context';
import { input, theme } from '../theme';

/**
 * Switch the active workspace. The switch purges the query cache (WORKSPACE-PURGE) so the board
 * never shows the previous tenant's nodes while the new tenant's data loads.
 */
export function WorkspaceSwitcher() {
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? '');
  const switchWorkspace = useSession((s) => s.switchWorkspace);
  const [next, setNext] = useState('');

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ color: theme.muted, fontSize: 12 }}>ws</span>
      <code style={{ color: theme.text, fontSize: 12 }}>{workspaceId.slice(0, 8)}…</code>
      <input
        aria-label="Switch workspace"
        placeholder="workspace id"
        style={{ ...input, width: 160, padding: '4px 8px' }}
        value={next}
        onChange={(e) => setNext(e.target.value)}
      />
      <button
        type="button"
        style={{ ...input, cursor: 'pointer' }}
        disabled={!next}
        onClick={() => {
          if (next) {
            switchWorkspace(next);
            setNext('');
          }
        }}
      >
        Switch
      </button>
    </div>
  );
}
