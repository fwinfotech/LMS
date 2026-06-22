// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, routeTransport, runtimeWith, tnode } from '../test-runtime';
import { QueryConsole } from './query-console';

const mount = (handler: Parameters<typeof routeTransport>[0]) => {
  const rt = runtimeWith(routeTransport(handler));
  render(
    <RuntimeProvider runtime={rt}>
      <QueryConsole />
    </RuntimeProvider>,
  );
};

describe('QueryConsole', () => {
  it('renders node results', async () => {
    mount((_m, path) =>
      path === '/v1/query' ? data(200, { kind: 'nodes', query: {}, nodes: [tnode('t1', { title: 'Found it' })] }) : apiErr(404, 'NOT_FOUND', 'x'),
    );
    fireEvent.click(screen.getByText('Run query'));
    expect(await screen.findByText('Found it')).toBeTruthy();
  });

  it('renders a PARSE_ERROR inline with line/column — never a crash', async () => {
    mount(() => apiErr(422, 'PARSE_ERROR', 'Expected a value', { line: 1, column: 14 }));
    fireEvent.click(screen.getByText('Run query'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('PARSE_ERROR');
    expect(alert.textContent).toContain('line 1');
    expect(alert.textContent).toContain('column 14');
  });

  it('renders aggregate rows', async () => {
    mount(() => data(200, { kind: 'aggregate', query: {}, rows: [{ group: 'done', count: 3 }] }));
    fireEvent.click(screen.getByText('Run query'));
    expect(await screen.findByText('done')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });
});
