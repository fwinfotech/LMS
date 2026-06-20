// @vitest-environment jsdom
import { messagesFor } from '@novaflow/i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { testRuntime, tnode } from '../test-runtime';
import { MyDayPage } from './my-day-page';
import { PomodoroTimer } from './pomodoro-timer';
import { WrapUpJournal } from './wrap-up-journal';

const mount = (ui: ReactElement, nodes = [tnode('t1', { title: 'No-due task' })]) => {
  const rt = testRuntime(nodes);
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
