import { isApiError } from '@repo/novaflow-api-client';
import { buildConnectorRows } from '@repo/view-blocks';
import { type FormEvent, useState } from 'react';

import { useConnectors, useCreateConnector, useSyncConnector } from '../hooks/use-billing';
import { button, input, theme } from '../theme';

const PROVIDERS = ['github', 'slack', 'calendar'];
const CONFIG_FIELD: Record<string, string> = { github: 'repo', slack: 'channel', calendar: 'calendarId' };

/**
 * 060 T071 — connectors page (US5). Connect GitHub/Slack/Calendar (entitlement-gated server-side),
 * trigger a sync, and view status/last-sync/item-counts/declared egress/quarantine.
 */
export function ConnectorsPage() {
  const connectors = useConnectors();
  const create = useCreateConnector();
  const sync = useSyncConnector();
  const [provider, setProvider] = useState('github');
  const [credential, setCredential] = useState('');
  const [configValue, setConfigValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    create.mutate(
      { provider, credential, config: { [CONFIG_FIELD[provider] ?? 'config']: configValue } },
      {
        onSuccess: () => { setCredential(''); setConfigValue(''); },
        onError: (err) => setError(isApiError(err) ? `${err.code}: ${err.message}` : 'Connect failed'),
      },
    );
  };

  const rows = connectors.data ? buildConnectorRows(connectors.data) : [];

  return (
    <div style={{ padding: 16, maxWidth: 760 }}>
      <h1>Connectors</h1>
      {error && <div role="alert" style={{ color: theme.danger, marginBottom: 12 }}>{error}</div>}
      <form onSubmit={onCreate} style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <select value={provider} onChange={(e) => setProvider(e.target.value)}>
          {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <input style={input} placeholder={CONFIG_FIELD[provider]} value={configValue} onChange={(e) => setConfigValue(e.target.value)} />
        <input style={input} placeholder="credential / token" value={credential} onChange={(e) => setCredential(e.target.value)} />
        <button style={button} type="submit">Connect</button>
      </form>

      {connectors.error && <div role="alert" style={{ color: theme.danger }}>Failed to load connectors.</div>}
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {rows.map((c) => (
          <li key={c.id} style={{ border: `1px solid ${theme.border}`, padding: 8, marginBottom: 8 }}>
            <div><strong>{c.provider}</strong> — {c.status}{c.quarantined ? ' ⚠' : ''}{c.errored ? ' (error)' : ''}</div>
            <div style={{ color: theme.muted, fontSize: 12 }}>egress: {c.declaredEgress.join(', ')} · last sync: {c.lastSync ?? 'never'} · items: {c.itemCount}</div>
            <button style={{ ...button, marginTop: 4 }} onClick={() => sync.mutate(c.id)}>Sync now</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
