import { Badge, Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';

import { useApiKeys, useWebhookEndpoints } from '../lib/api-hooks';

/** Integrations & webhooks (031): outbound endpoints + managed API keys (hashes only, never secrets). */
export const Integrations = (): ReactNode => {
  const endpoints = useWebhookEndpoints();
  const keys = useApiKeys();

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader eyebrow="Integrations" title="Webhooks & API keys" />
      <Card>
        <h2 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>Webhook endpoints</h2>
        {endpoints.isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        <div style={{ display: 'grid', gap: 8 }}>
          {(endpoints.data ?? []).map((e) => (
            <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Badge tone={e.active ? 'success' : 'warn'}>{e.active ? 'active' : 'paused'}</Badge>
              <code style={{ flex: 1 }}>{e.url}</code>
              <span style={{ color: 'var(--muted)', fontSize: 13 }}>{e.eventTypes.join(', ')}</span>
            </div>
          ))}
          {!endpoints.isLoading && (endpoints.data ?? []).length === 0 && (
            <p style={{ color: 'var(--muted)' }}>No endpoints registered.</p>
          )}
        </div>
      </Card>

      <Card>
        <h2 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>API keys</h2>
        {keys.isLoading && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        <div style={{ display: 'grid', gap: 8 }}>
          {(keys.data ?? []).map((k) => (
            <div key={k.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Badge tone={k.revokedAt === null ? 'success' : 'danger'}>
                {k.revokedAt === null ? 'active' : 'revoked'}
              </Badge>
              <span style={{ flex: 1 }}>{k.name}</span>
              <code style={{ color: 'var(--muted)' }}>{k.prefix}…</code>
            </div>
          ))}
          {!keys.isLoading && (keys.data ?? []).length === 0 && (
            <p style={{ color: 'var(--muted)' }}>No API keys.</p>
          )}
        </div>
      </Card>
    </div>
  );
};
