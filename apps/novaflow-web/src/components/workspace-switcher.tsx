import { useState } from 'react';

import { useRuntime, useSession } from '../lib/runtime-context';
import { performSwitchWorkspace } from '../store/session';
import { input, theme } from '../theme';

/**
 * Switch the active workspace. The switch purges the query cache (WORKSPACE-PURGE) so the board never
 * shows the previous tenant's nodes, and RE-RESOLVES the server role for the new workspace (FR-032):
 * the role always reflects the membership in the active workspace, never a client-picked value.
 */
export function WorkspaceSwitcher() {
  const runtime = useRuntime();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? '');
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
            void performSwitchWorkspace(runtime.client, runtime.sessionStore, next);
            setNext('');
          }
        }}
      >
        Switch
      </button>
    </div>
  );
}
