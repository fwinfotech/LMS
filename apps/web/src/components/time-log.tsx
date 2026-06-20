import { useState } from 'react';

import { useLogManualTime, useTaskTotalSeconds, useTimeEntries } from '../hooks/use-time-tracking';
import { formatClock } from '../lib/pomodoro';
import { button, card, theme } from '../theme';

/**
 * 054 US1: per-task TimeEntry list + total + a manual-entry form (FR-005/FR-006). The total comes from
 * the shared `totalTrackedSeconds` derivation (INV-TIME-SUM); listing/creating route through the typed,
 * offline-capable api-client. This component is thin presentation over those.
 */
export function TimeLog({ taskId }: { taskId: string }) {
  const { data: entries, isLoading } = useTimeEntries(taskId);
  const totalSeconds = useTaskTotalSeconds(taskId);
  const logManual = useLogManualTime();
  const [minutes, setMinutes] = useState('');

  const submit = (): void => {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - mins * 60_000);
    logManual.mutate(
      { taskId, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(), durationSeconds: Math.round(mins * 60) },
      { onSuccess: () => setMinutes('') },
    );
  };

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
        <span style={{ color: theme.muted }}>Tracked</span>
        <strong aria-label="total tracked time" style={{ fontVariantNumeric: 'tabular-nums' }}>{formatClock(totalSeconds)}</strong>
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        <input
          aria-label="minutes to log"
          type="number"
          min={1}
          placeholder="min"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          style={{ width: 72, background: theme.panelAlt, color: theme.text, border: `1px solid ${theme.border}`, borderRadius: 6, padding: '4px 8px' }}
        />
        <button type="button" style={button} disabled={logManual.isPending} onClick={submit}>
          Log time
        </button>
      </div>

      {isLoading ? (
        <div style={{ color: theme.muted, fontSize: 12 }}>Loading…</div>
      ) : (entries ?? []).length === 0 ? (
        <div style={{ color: theme.muted, fontSize: 12 }}>No time logged yet.</div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
          {(entries ?? []).map((e) => (
            <li key={e.id} style={{ ...card, fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: theme.muted }}>{e.source}</span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatClock(e.durationSeconds)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
