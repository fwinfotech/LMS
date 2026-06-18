/**
 * Pure Pomodoro state machine (PRD §16 Focus). All transitions are a pure reducer so the timer is
 * deterministic and fully testable; the React hook only supplies the tick. Invariants the reducer
 * guarantees: `remaining` is always within [0, phase-duration], focus↔break alternate, and a focus
 * session is counted exactly once (on the focus→break transition).
 */
export interface PomodoroConfig {
  focusSeconds: number;
  breakSeconds: number;
}

export const DEFAULT_POMODORO: PomodoroConfig = { focusSeconds: 25 * 60, breakSeconds: 5 * 60 };

export type PomodoroPhase = 'focus' | 'break';
export type PomodoroStatus = 'idle' | 'running' | 'paused';

export interface PomodoroState {
  phase: PomodoroPhase;
  status: PomodoroStatus;
  remaining: number;
  completedFocus: number;
  config: PomodoroConfig;
}

export type PomodoroAction =
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'reset' }
  | { type: 'skip' }
  | { type: 'tick' };

export function initPomodoro(config: PomodoroConfig = DEFAULT_POMODORO): PomodoroState {
  return { phase: 'focus', status: 'idle', remaining: config.focusSeconds, completedFocus: 0, config };
}

function durationFor(phase: PomodoroPhase, config: PomodoroConfig): number {
  return phase === 'focus' ? config.focusSeconds : config.breakSeconds;
}

/** Advance to the next phase, preserving run status; count a focus session on focus→break. */
function advance(state: PomodoroState): PomodoroState {
  const nextPhase: PomodoroPhase = state.phase === 'focus' ? 'break' : 'focus';
  return {
    ...state,
    phase: nextPhase,
    remaining: durationFor(nextPhase, state.config),
    completedFocus: state.phase === 'focus' ? state.completedFocus + 1 : state.completedFocus,
  };
}

export function pomodoroReducer(state: PomodoroState, action: PomodoroAction): PomodoroState {
  switch (action.type) {
    case 'start':
      return state.status === 'idle' ? { ...state, status: 'running' } : state;
    case 'pause':
      return state.status === 'running' ? { ...state, status: 'paused' } : state;
    case 'resume':
      return state.status === 'paused' ? { ...state, status: 'running' } : state;
    case 'reset':
      return initPomodoro(state.config);
    case 'skip':
      return advance(state);
    case 'tick': {
      if (state.status !== 'running') return state;
      if (state.remaining > 1) return { ...state, remaining: state.remaining - 1 };
      return advance(state); // phase complete → roll into the next phase, still running
    }
  }
}

export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
