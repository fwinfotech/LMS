import { useEffect, useMemo, useReducer, useRef } from 'react';

import { usePersistFocusTime } from '../hooks/use-time-tracking';
import { FocusSession } from '../lib/focus-session';
import { DEFAULT_POMODORO, formatClock, initPomodoro, pomodoroReducer } from '../lib/pomodoro';
import { button, theme } from '../theme';

/**
 * Focus timer (PRD §16). Pure reducer + a 1s tick; alternates focus/break. 054 US1: when a `taskId` is
 * provided, start/stop also drive a durable {@link FocusSession} that heartbeats (≤60s) and materializes
 * the focused time into a TimeEntry on stop — so a closed tab no longer evaporates the work. With no
 * task selected the timer behaves exactly as before (ephemeral), so existing usage is unchanged.
 */
export function PomodoroTimer({ taskId }: { taskId?: string } = {}) {
  const [state, dispatch] = useReducer(pomodoroReducer, DEFAULT_POMODORO, initPomodoro);
  const persistFocus = usePersistFocusTime();

  // One FocusSession per mount, wired to the offline-capable persist mutation.
  const persistRef = useRef(persistFocus);
  persistRef.current = persistFocus;
  const session = useMemo(
    () =>
      new FocusSession({
        persist: async (input) => {
          await persistRef.current.mutateAsync({
            taskId: input.taskId,
            startedAt: input.startedAt,
            endedAt: input.endedAt,
            durationSeconds: input.durationSeconds,
            idempotencyKey: input.idempotencyKey,
          });
        },
      }),
    [],
  );

  // 1s tick while running.
  useEffect(() => {
    if (state.status !== 'running') return;
    const id = setInterval(() => dispatch({ type: 'tick' }), 1000);
    return () => clearInterval(id);
  }, [state.status]);

  // Heartbeat the active session at the cadence so an unexpected exit loses ≤60s (FR-003).
  useEffect(() => {
    if (state.status !== 'running' || !taskId) return;
    const id = setInterval(() => void session.heartbeat(), 15_000);
    return () => clearInterval(id);
  }, [state.status, taskId, session]);

  // On unmount, flush any in-flight focused time (best-effort durability).
  useEffect(() => () => void session.stop(), [session]);

  const onStart = (): void => {
    dispatch({ type: 'start' });
    if (taskId) void session.start(taskId);
  };
  const onStop = (action: 'pause' | 'reset'): void => {
    dispatch({ type: action });
    if (taskId) void session.stop();
  };

  const ghost = { background: 'transparent', color: theme.muted, border: `1px solid ${theme.border}`, borderRadius: 6, padding: '6px 12px', cursor: 'pointer', fontSize: 13 } as const;

  return (
    <div style={{ textAlign: 'center' }}>
      <div style={{ color: state.phase === 'focus' ? theme.accent : theme.success, fontSize: 12, textTransform: 'uppercase', letterSpacing: 1 }}>
        {state.phase}
      </div>
      <div aria-label="time remaining" style={{ fontSize: 44, fontVariantNumeric: 'tabular-nums', margin: '4px 0' }}>
        {formatClock(state.remaining)}
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
        {state.status === 'idle' && (
          <button type="button" style={button} onClick={onStart}>
            Start
          </button>
        )}
        {state.status === 'running' && (
          <button type="button" style={button} onClick={() => onStop('pause')}>
            Pause
          </button>
        )}
        {state.status === 'paused' && (
          <button type="button" style={button} onClick={() => dispatch({ type: 'resume' })}>
            Resume
          </button>
        )}
        <button type="button" style={ghost} onClick={() => dispatch({ type: 'skip' })}>
          Skip
        </button>
        <button type="button" style={ghost} onClick={() => onStop('reset')}>
          Reset
        </button>
      </div>
      <div style={{ color: theme.muted, fontSize: 12, marginTop: 8 }}>{state.completedFocus} focus sessions</div>
    </div>
  );
}
