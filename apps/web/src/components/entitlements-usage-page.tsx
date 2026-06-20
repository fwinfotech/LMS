import { buildEntitlementsView, buildUsageView } from '@novaflow/view-blocks';

import { useEntitlements, useUsage } from '../hooks/use-billing';
import { theme } from '../theme';

/**
 * 060 T044/T051 — entitlements + usage dashboard (US2/US3). Shows granted flags, per-limit
 * consumption-vs-limit, and per-period usage totals for the active workspace only.
 */
export function EntitlementsUsagePage() {
  const entitlements = useEntitlements();
  const usage = useUsage();

  if (entitlements.isLoading) return <div style={{ padding: 16 }}>Loading entitlements…</div>;
  if (entitlements.error) return <div role="alert" style={{ padding: 16, color: theme.danger }}>Failed to load entitlements.</div>;
  if (!entitlements.data) return null;

  const view = buildEntitlementsView(entitlements.data);
  const usageRows = usage.data ? buildUsageView(usage.data.totals) : [];

  return (
    <div style={{ padding: 16, maxWidth: 720 }}>
      <h1>Plan & usage</h1>
      <p>Tier: <strong data-testid="ent-tier">{view.tier}</strong></p>

      <h2>Features</h2>
      <ul>
        {view.flags.map((f) => (
          <li key={f.key}>{f.key}: {f.granted ? '✓ included' : '✗ not in plan'}</li>
        ))}
      </ul>

      <h2>Limits</h2>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <thead>
          <tr><th style={cell}>Resource</th><th style={cell}>Used</th><th style={cell}>Limit</th><th style={cell}>%</th></tr>
        </thead>
        <tbody>
          {view.limits.map((l) => (
            <tr key={l.key} style={l.atLimit ? { color: theme.danger } : undefined}>
              <td style={cell}>{l.key}</td>
              <td style={cell}>{l.current}</td>
              <td style={cell}>{l.limit}</td>
              <td style={cell}>{l.percent}%</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Usage ({usage.data?.period ?? '…'})</h2>
      {usageRows.length === 0 ? (
        <p style={{ color: theme.muted }}>No usage recorded this period.</p>
      ) : (
        <ul>
          {usageRows.map((u) => <li key={u.metric}>{u.metric}: {u.total}</li>)}
        </ul>
      )}
    </div>
  );
}

const cell = { border: `1px solid ${theme.border}`, padding: '4px 8px', textAlign: 'left' as const };
