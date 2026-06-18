import { cycleTimeStats, type Forecast, monteCarloCompletion } from '@novaflow/forecasting';

import { useNodes } from '../hooks/use-nodes';
import { backlogCount, cycleTimes, throughputByPeriod } from '../lib/insights';
import { theme } from '../theme';
import { ErrorBanner, Loading } from './status';

const panel = { background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, padding: 16 } as const;
const big = { fontSize: 28, fontVariantNumeric: 'tabular-nums' } as const;
const muted = { color: theme.muted, fontSize: 12 } as const;

/** Delivery analytics dashboard: Monte Carlo forecast, cycle-time percentiles, throughput. */
export function InsightsView({ now = Date.now() }: { now?: number }) {
  const { data, isLoading, error } = useNodes('tasks');
  if (isLoading) return <Loading label="Loading insights…" />;
  if (error) return <ErrorBanner error={error} />;

  const tasks = data ?? [];
  const backlog = backlogCount(tasks);
  const samples = throughputByPeriod(tasks, { periods: 12, now });

  let forecast: Forecast | null = null;
  let forecastMsg = '';
  try {
    forecast = monteCarloCompletion({ backlog, throughputSamples: samples });
  } catch {
    forecastMsg = 'Not enough completed-task history to forecast yet (needs weeks with completions).';
  }

  const cts = cycleTimes(tasks);
  const cycle = cts.length ? cycleTimeStats(cts) : null;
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
          <div style={{ ...muted, marginTop: 8 }}>{forecastMsg}</div>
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
        <h3 style={{ marginTop: 0, fontSize: 14 }}>Throughput (last 12 weeks)</h3>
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
