import { useEffect, useReducer } from 'react';

import { DEFAULT_POMODORO, formatClock, initPomodoro, pomodoroReducer } from '../lib/pomodoro';
import { button, theme } from '../theme';

/** Focus timer (PRD §16). Pure reducer + a 1s tick; alternates focus/break. */
export function PomodoroTimer() {
  const [state, dispatch] = useReducer(pomodoroReducer, DEFAULT_POMODORO, initPomodoro);

  useEffect(() => {
    if (state.status !== 'running') return;
    const id = setInterval(() => dispatch({ type: 'tick' }), 1000);
    return () => clearInterval(id);
  }, [state.status]);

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
          <button type="button" style={button} onClick={() => dispatch({ type: 'start' })}>
            Start
          </button>
        )}
        {state.status === 'running' && (
          <button type="button" style={button} onClick={() => dispatch({ type: 'pause' })}>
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
        <button type="button" style={ghost} onClick={() => dispatch({ type: 'reset' })}>
          Reset
        </button>
      </div>
      <div style={{ color: theme.muted, fontSize: 12, marginTop: 8 }}>{state.completedFocus} focus sessions</div>
    </div>
  );
}
