import { useAnalytics } from '../hooks/use-analytics';
import { theme } from '../theme';
import { ErrorBanner, Loading } from './status';

const panel = { background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, padding: 16 } as const;
const big = { fontSize: 28, fontVariantNumeric: 'tabular-nums' } as const;
const muted = { color: theme.muted, fontSize: 12 } as const;

/**
 * Delivery analytics dashboard. The numbers are computed SERVER-SIDE and fetched via the shared
 * `@novaflow/analytics` contract (048) — this component no longer downloads every node or runs the
 * metric math locally (FR-003/FR-005). On error it renders a banner, never a blank screen (Art. IX).
 */
export function InsightsView({ now }: { now?: number }) {
  const { data, isLoading, error } = useAnalytics(now !== undefined ? { now } : {});
  if (isLoading) return <Loading label="Loading insights…" />;
  if (error) return <ErrorBanner error={error} />;
  if (!data) return <Loading label="Loading insights…" />;

  const backlog = data.backlog;
  const forecast = data.forecast && 'p50' in data.forecast ? data.forecast : null;
  const cycle = data.cycleTime && data.cycleTime.count > 0 ? data.cycleTime : null;
  const samples = data.throughput?.counts ?? [];
  const maxThroughput = Math.max(1, ...samples);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, padding: 16, color: theme.text }}>
      <div style={panel}>
        <h3 style={{ marginTop: 0, fontSize: 14 }}>Forecast</h3>
        <div style={muted}>backlog: {backlog} tasks</div>
        {forecast ? (
          <div style={{ display: 'flex', gap: 24, marginTop: 8 }}>
            <div>
              <div style={muted}>P50</div>
              <div style={big}>{forecast.p50}</div>
              <div style={muted}>weeks</div>
            </div>
            <div>
              <div style={muted}>P85</div>
              <div style={big}>{forecast.p85}</div>
              <div style={muted}>weeks</div>
            </div>
          </div>
        ) : (
          <div style={{ ...muted, marginTop: 8 }}>
            Not enough completed-task history to forecast yet (needs weeks with completions).
          </div>
        )}
      </div>

      <div style={panel}>
        <h3 style={{ marginTop: 0, fontSize: 14 }}>Cycle time</h3>
        {cycle ? (
          <div style={{ display: 'flex', gap: 20, marginTop: 8 }}>
            {(['p50', 'p85', 'p95'] as const).map((k) => (
              <div key={k}>
                <div style={muted}>{k.toUpperCase()}</div>
                <div style={big}>{cycle[k].toFixed(1)}</div>
                <div style={muted}>days</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ ...muted, marginTop: 8 }}>No completed tasks yet.</div>
        )}
      </div>

      <div style={panel}>
        <h3 style={{ marginTop: 0, fontSize: 14 }}>Throughput (last {samples.length} weeks)</h3>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 60, marginTop: 8 }}>
          {samples.map((v, i) => (
            <div
              key={i}
              title={`${v}`}
              style={{ flex: 1, height: `${(v / maxThroughput) * 100}%`, minHeight: 2, background: theme.accent, borderRadius: 2 }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
