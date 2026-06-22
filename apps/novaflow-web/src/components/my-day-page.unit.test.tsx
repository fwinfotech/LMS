// @vitest-environment jsdom
import { messagesFor } from '@repo/novaflow-i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { testRuntime, tnode } from '../test-runtime';
import { CelebrationBanner } from './celebration';
import { MyDayPage } from './my-day-page';
import { MyDayView } from './my-day-view';
import { PomodoroTimer } from './pomodoro-timer';
import { WipWarnings } from './wip-warning';
import { WrapUpJournal } from './wrap-up-journal';

const mount = (ui: ReactElement, nodes = [tnode('t1', { title: 'No-due task' })], wipLimits: Record<string, number> = {}) => {
  const rt = testRuntime(nodes, true, wipLimits);
  render(
    <RuntimeProvider runtime={rt}>
      <IntlProvider locale="en" messages={messagesFor('en')}>
        {ui}
      </IntlProvider>
    </RuntimeProvider>,
  );
  return rt;
};

describe('My Day productivity page', () => {
  it('renders My Day sections, the focus timer, and the journal', async () => {
    mount(<MyDayPage />);
    expect(await screen.findByText('No-due task')).toBeTruthy(); // undated → My Day
    expect(screen.getByText('Focus')).toBeTruthy();
    expect(screen.getByLabelText('time remaining')).toBeTruthy();
    expect(screen.getByLabelText('Wrap-up journal')).toBeTruthy();
  });

  it('Pomodoro starts and shows running controls', () => {
    mount(<PomodoroTimer />);
    expect(screen.getByText('Start')).toBeTruthy();
    fireEvent.click(screen.getByText('Start'));
    expect(screen.getByText('Pause')).toBeTruthy(); // transitioned to running
  });

  it('journal save persists text to the runtime store', async () => {
    const rt = mount(<WrapUpJournal />);
    const textarea = screen.getByLabelText('Wrap-up journal');
    fireEvent.change(textarea, { target: { value: 'finished the report' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(async () => {
      const dates = await rt.journal.dates();
      expect(dates.length).toBe(1);
      expect(await rt.journal.read(dates[0]!)).toBe('finished the report');
    });
  });
});

// 054 T026: My Day is WIP-aware and celebrates completions. The owner accountId in testRuntime is 'a'.
const owned = (id: string, status: string) => tnode(id, { title: id, status, assignee: 'a' });

describe('My Day WIP warning (US2, T026)', () => {
  it('renders an over-limit warning when owned in-progress count exceeds the limit', async () => {
    const four = ['t1', 't2', 't3', 't4'].map((id) => owned(id, 'in_progress'));
    mount(<MyDayView />, four, { in_progress: 3 });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('in_progress');
    expect(alert.textContent).toContain('4');
    expect(alert.textContent).toContain('3');
  });

  it('renders NO warning at exactly the limit (inclusive boundary)', async () => {
    const three = ['t1', 't2', 't3'].map((id) => owned(id, 'in_progress'));
    mount(<MyDayView />, three, { in_progress: 3 });
    await screen.findByText('t1');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renders NO warning when no limit is configured (opt-in / silent)', async () => {
    const four = ['t1', 't2', 't3', 't4'].map((id) => owned(id, 'in_progress'));
    mount(<MyDayView />, four, {});
    await screen.findByText('t1');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('WipWarnings clears reactively when the over-limit set drops to the limit (re-render)', () => {
    const { rerender } = render(
      <WipWarnings warnings={[{ status: 'in_progress', count: 4, limit: 3 }]} />,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    // A task moved to done → no warnings → the banner clears without any reload.
    rerender(<WipWarnings warnings={[]} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('My Day celebration (US3, T026)', () => {
  it('shows one dismissible celebration and hides it on dismiss', () => {
    const { rerender } = render(
      <CelebrationBanner celebration={{ taskIds: ['t1'], count: 1, key: 't1' }} onDismiss={() => undefined} />,
    );
    expect(screen.getByRole('status', { name: 'celebration' })).toBeTruthy();
    // Parent dismissal sets celebration to null → banner disappears (does not reappear on refresh).
    rerender(<CelebrationBanner celebration={null} onDismiss={() => undefined} />);
    expect(screen.queryByRole('status', { name: 'celebration' })).toBeNull();
  });

  it('coalesces a bulk completion into one celebration ("N tasks complete!")', () => {
    render(
      <CelebrationBanner celebration={{ taskIds: ['a', 'b', 'c'], count: 3, key: 'a,b,c' }} onDismiss={() => undefined} />,
    );
    expect(screen.getByText(/3 tasks complete/)).toBeTruthy();
  });
});
