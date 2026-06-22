import { isApiError } from '@repo/novaflow-api-client';
import { buildWebhookDeliveryRows, buildWebhookEndpointRows } from '@repo/view-blocks';
import { type FormEvent, useState } from 'react';

import { useCreateWebhook, useSetWebhookState, useWebhookDeliveries, useWebhooks } from '../hooks/use-billing';
import { button, input, theme } from '../theme';

/**
 * 060 T060 — webhooks page (US4). Endpoint CRUD, delivery history, disable/enable/rotate, quarantine
 * state. The plan limit (max_webhook_endpoints) is enforced server-side; an over-limit create surfaces
 * a typed LIMIT_REACHED banner (Art. IX).
 */
export function WebhooksPage() {
  const endpoints = useWebhooks();
  const create = useCreateWebhook();
  const setState = useSetWebhookState();
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState('node.created');
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const deliveries = useWebhookDeliveries(selected);

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    create.mutate(
      { url, events: events.split(',').map((s) => s.trim()).filter(Boolean) },
      {
        onSuccess: () => setUrl(''),
        onError: (err) => setError(isApiError(err) ? `${err.code}: ${err.message}` : 'Create failed'),
      },
    );
  };

  const rows = endpoints.data ? buildWebhookEndpointRows(endpoints.data) : [];
  const deliveryRows = deliveries.data ? buildWebhookDeliveryRows(deliveries.data) : [];

  return (
    <div style={{ padding: 16, maxWidth: 760 }}>
      <h1>Webhooks</h1>
      {error && <div role="alert" style={{ color: theme.danger, marginBottom: 12 }}>{error}</div>}
      <form onSubmit={onCreate} style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <input style={input} placeholder="https://example.com/hook" value={url} onChange={(e) => setUrl(e.target.value)} />
        <input style={input} placeholder="events" value={events} onChange={(e) => setEvents(e.target.value)} />
        <button style={button} type="submit">Register</button>
      </form>

      {endpoints.error && <div role="alert" style={{ color: theme.danger }}>Failed to load endpoints.</div>}
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {rows.map((ep) => (
          <li key={ep.id} style={{ border: `1px solid ${theme.border}`, padding: 8, marginBottom: 8 }}>
            <div><strong>{ep.url}</strong> — {ep.status}{ep.quarantined ? ' ⚠ quarantined' : ''}</div>
            <div style={{ color: theme.muted, fontSize: 12 }}>{ep.events.join(', ')}</div>
            <div style={{ marginTop: 4, display: 'flex', gap: 6 }}>
              <button style={button} onClick={() => setState.mutate({ id: ep.id, state: ep.disabled ? 'enable' : 'disable' })}>{ep.disabled ? 'Enable' : 'Disable'}</button>
              <button style={button} onClick={() => setState.mutate({ id: ep.id, state: 'rotate' })}>Rotate secret</button>
              <button style={button} onClick={() => setSelected(ep.id)}>History</button>
            </div>
          </li>
        ))}
      </ul>

      {selected && (
        <div>
          <h2>Delivery history</h2>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr><th style={cell}>Attempt</th><th style={cell}>Status</th><th style={cell}>Code</th><th style={cell}>Next retry</th></tr></thead>
            <tbody>
              {deliveryRows.map((d) => (
                <tr key={d.id}><td style={cell}>{d.attempt}</td><td style={cell}>{d.status}</td><td style={cell}>{d.responseCode ?? '—'}</td><td style={cell}>{d.nextRetry ?? '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const cell = { border: `1px solid ${theme.border}`, padding: '4px 8px', textAlign: 'left' as const };
