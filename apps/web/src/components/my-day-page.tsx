import { theme } from '../theme';
import { MyDayView } from './my-day-view';
import { PomodoroTimer } from './pomodoro-timer';
import { WrapUpJournal } from './wrap-up-journal';

const panel = { background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, padding: 16 } as const;

/** "My Day" productivity page (PRD §16): tasks for today + a focus timer + a wrap-up journal. */
export function MyDayPage() {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', gap: 16, padding: 16, color: theme.text }}>
      <div style={panel}>
        <h3 style={{ marginTop: 0, fontSize: 14 }}>My Day</h3>
        <MyDayView />
      </div>
      <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
        <div style={panel}>
          <h3 style={{ marginTop: 0, fontSize: 14 }}>Focus</h3>
          <PomodoroTimer />
        </div>
        <div style={panel}>
          <h3 style={{ marginTop: 0, fontSize: 14 }}>Wrap-up</h3>
          <WrapUpJournal />
        </div>
      </div>
    </div>
  );
}
