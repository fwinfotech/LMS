import { isApiError, type WhatIfResult } from '@repo/novaflow-api-client';
import { buildScheduleView, type ScheduleFilter, type SlipRisk } from '@repo/view-blocks';
import { useState } from 'react';

import { useSchedule } from '../hooks/use-schedule';
import { useClient } from '../lib/runtime-context';
import { theme } from '../theme';
import { ErrorBoundary } from './error-boundary';
import { Empty, ErrorBanner, Loading } from './status';

const panel = { background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, padding: 16 } as const;
const muted = { color: theme.muted, fontSize: 12 } as const;
const big = { fontSize: 28, fontVariantNumeric: 'tabular-nums' } as const;

const RISK_COLOR: Record<SlipRisk, string> = {
  critical: theme.danger,
  'at-risk': theme.warning,
  safe: theme.muted,
};

function RiskBadge({ risk }: { risk: SlipRisk }) {
  return (
    <span
      data-testid={`risk-${risk}`}
      style={{
        display: 'inline-block',
        padding: '2px 8px',
        borderRadius: 999,
        fontSize: 11,
        color: theme.accentText,
        background: RISK_COLOR[risk],
        textTransform: 'capitalize',
      }}
    >
      {risk}
    </span>
  );
}

/** The what-if modeler (US3): pick a task + candidate duration, render baseline/new/moved or a banner. */
function WhatIfModeler({ taskIds }: { taskIds: string[] }) {
  const client = useClient();
  const [taskId, setTaskId] = useState(taskIds[0] ?? '');
  const [duration, setDuration] = useState('0');
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [error, setError] = useState<unknown>(null);

  const run = async () => {
    setError(null);
    setResult(null);
    try {
      const r = await client.scheduleWhatIf({ taskId, duration: Number(duration) });
      setResult(r);
    } catch (err) {
      setError(err);
    }
  };

  const cycle = isApiError(error) && (error.details as { reason?: string } | undefined)?.reason === 'DEPENDENCY_CYCLE';

  return (
    <div style={panel}>
      <h3 style={{ marginTop: 0, fontSize: 14 }}>What-if: model a slip</h3>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="What-if task" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
          {taskIds.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
        <input
          aria-label="Candidate duration"
          type="number"
          min={0}
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          style={{ width: 80 }}
        />
        <button type="button" onClick={() => void run()}>
          Run what-if
        </button>
      </div>
      {cycle && (
        <div role="alert" style={{ ...muted, color: theme.danger, marginTop: 8 }}>
          The dependency graph contains a cycle; the schedule cannot be computed.
        </div>
      )}
      {error !== null && !cycle && <ErrorBanner error={error} />}
      {result && (
        <div style={{ display: 'flex', gap: 24, marginTop: 12 }}>
          <div>
            <div style={muted}>Baseline</div>
            <div style={big}>{result.baselineDuration}</div>
          </div>
          <div>
            <div style={muted}>New</div>
            <div style={big}>{result.newDuration}</div>
          </div>
          <div>
            <div style={muted}>Milestone moved</div>
            <div style={big} data-testid="whatif-moved">
              {result.movedMilestone ? 'Yes' : 'No'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ScheduleViewInner() {
  const [filter, setFilter] = useState<ScheduleFilter>('all');
  const { data, isLoading, error } = useSchedule();

  if (isLoading) return <Loading label="Loading schedule…" />;
  if (error) {
    const cycle = isApiError(error) && (error.details as { reason?: string } | undefined)?.reason === 'DEPENDENCY_CYCLE';
    if (cycle) {
      return (
        <div role="alert" style={{ ...panel, margin: 16, color: theme.danger }}>
          The dependency graph contains a cycle; the critical path cannot be computed. Resolve the cycle
          to view the schedule.
        </div>
      );
    }
    return <ErrorBanner error={error} />;
  }
  if (!data) return <Loading label="Loading schedule…" />;

  const view = buildScheduleView(data, { filter });

  if (view.empty) {
    return <Empty label="No tasks to schedule yet. Add tasks and depends_on edges to see the critical path." />;
  }

  return (
    <div style={{ display: 'grid', gap: 16, padding: 16, color: theme.text }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
        <div style={panel}>
          <h3 style={{ marginTop: 0, fontSize: 14 }}>Project duration</h3>
          <div style={big} data-testid="project-duration">
            {view.duration}
          </div>
          <div style={muted}>working days</div>
          {view.zeroDuration && <div style={{ ...muted, marginTop: 8 }}>All tasks have zero duration.</div>}
          {view.hasDefaultedDurations && (
            <div style={{ ...muted, marginTop: 8 }}>Some tasks used the default duration (0 days).</div>
          )}
        </div>
        <div style={panel}>
          <h3 style={{ marginTop: 0, fontSize: 14 }}>Critical path</h3>
          <div data-testid="critical-path" style={{ fontSize: 13 }}>
            {view.criticalPath.length ? view.criticalPath.join(' → ') : 'None'}
          </div>
        </div>
      </div>

      <WhatIfModeler taskIds={data.tasks.map((t) => t.id)} />

      <div style={panel}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 14 }}>Tasks</h3>
          <label style={{ ...muted, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="checkbox"
              aria-label="Show only at-risk and critical"
              checked={filter === 'risky'}
              onChange={(e) => setFilter(e.target.checked ? 'risky' : 'all')}
            />
            Risky only
          </label>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: theme.muted }}>
              <th>Task</th>
              <th>ES</th>
              <th>EF</th>
              <th>LS</th>
              <th>LF</th>
              <th>Slack</th>
              <th>Risk</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((r) => (
              <tr
                key={r.id}
                data-testid={`row-${r.id}`}
                style={{ borderTop: `1px solid ${theme.border}`, fontWeight: r.critical ? 600 : 400 }}
              >
                <td>
                  {r.id}
                  {r.critical && (
                    <span data-testid={`critical-${r.id}`} style={{ color: theme.danger, marginLeft: 6 }}>
                      ★
                    </span>
                  )}
                </td>
                <td>{r.es}</td>
                <td>{r.ef}</td>
                <td>{r.ls}</td>
                <td>{r.lf}</td>
                <td>{r.slack}</td>
                <td>
                  <RiskBadge risk={r.slipRisk} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Critical-path & scheduling dashboard (047). Thin presentation over the shared view selector. */
export function ScheduleView() {
  return (
    <ErrorBoundary>
      <ScheduleViewInner />
    </ErrorBoundary>
  );
}
