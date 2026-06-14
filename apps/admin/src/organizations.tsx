import { Badge, Card } from '@repo/ui-web';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { useAuth } from './lib/auth';

interface OrgView {
  id: string;
  name: string;
  handle: string;
  status: string;
}

interface Envelope<T> {
  data: T;
}

const toneFor = (status: string): 'success' | 'warn' | 'danger' =>
  status === 'active' ? 'success' : status === 'suspended' ? 'warn' : 'danger';

/** Platform-admin organizations list (006/031), now over the authenticated session transport. */
export const Organizations = (): ReactNode => {
  const { apiFetch } = useAuth();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['organizations'],
    queryFn: async () => {
      const res = await apiFetch('/v1/organizations?limit=20');
      const body = (await res.json()) as Envelope<{ items: OrgView[] }>;
      return body.data.items;
    },
  });

  if (isLoading) return <Card>Loading organizations…</Card>;
  if (isError) return <Card>Could not load organizations.</Card>;

  return (
    <Card>
      <h2 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>Organizations</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {(data ?? []).map((o) => (
          <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong>{o.name}</strong>
            <span style={{ color: 'var(--faint)', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
              @{o.handle}
            </span>
            <span style={{ flex: 1 }} />
            <Badge tone={toneFor(o.status)}>{o.status}</Badge>
          </div>
        ))}
        {(data ?? []).length === 0 ? (
          <span style={{ color: 'var(--muted)' }}>No organizations yet.</span>
        ) : null}
      </div>
    </Card>
  );
};
