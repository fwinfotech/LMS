// @vitest-environment jsdom
import type { GraphNode } from '@repo/novaflow-api-client';
import { messagesFor } from '@repo/novaflow-i18n';
import { render, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { nodesTransport, tnode } from '../test-runtime';
import { LiveRegionProvider } from '../ui';
import { BoardView } from './board-view';
import { CalendarView } from './calendar-view';
import { ConflictInbox } from './conflict-card';
import { MyDayView } from './my-day-view';
import { QueryConsole } from './query-console';
import { TableView } from './table-view';
import { TimelineView } from './timeline-view';

/**
 * INTEGRATION (axe) (FR-017/SC-006): an automated accessibility scan of each primary view reports zero
 * critical/serious violations. (axe's color-contrast rule cannot run under jsdom; AA contrast is gated
 * separately by the design-tokens contrast unit test.)
 */
const NODES: GraphNode[] = [
  tnode('t1', { title: 'Alpha', status: 'open', date: '2026-06-20' }),
  tnode('t2', { title: 'Beta', status: 'done' }),
];

function mount(view: ReactElement, nodes: GraphNode[] = NODES) {
  const rt = createRuntime({ baseUrl: 'http://test', transport: nodesTransport(nodes) });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
  return render(
    <RuntimeProvider runtime={rt}>
      <IntlProvider locale="en" messages={messagesFor('en')}>
        <LiveRegionProvider>
          <MemoryRouter>
            <main>{view}</main>
          </MemoryRouter>
        </LiveRegionProvider>
      </IntlProvider>
    </RuntimeProvider>,
  );
}

async function scan(container: HTMLElement) {
  const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
  const bad = (results.violations ?? []).filter((v) => v.impact === 'critical' || v.impact === 'serious');
  return bad;
}

const VIEWS: Array<[string, ReactElement]> = [
  ['board', <BoardView key="b" />],
  ['table', <TableView key="t" />],
  ['timeline', <TimelineView key="tl" />],
  ['calendar', <CalendarView key="c" />],
  ['my-day', <MyDayView key="md" />],
  ['query-console', <QueryConsole key="q" />],
  ['conflict-inbox', <ConflictInbox key="ci" />],
];

describe('primary views a11y (axe)', () => {
  it.each(VIEWS)('%s view has no critical/serious violations', async (_name, view) => {
    const { container } = mount(view);
    // let async views settle
    await waitFor(() => expect(container.querySelector('main')).toBeTruthy());
    await new Promise((r) => setTimeout(r, 0));
    expect(await scan(container)).toEqual([]);
  });
});
