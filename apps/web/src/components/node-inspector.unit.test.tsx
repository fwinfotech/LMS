// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, routeTransport, runtimeWith } from '../test-runtime';
import { NodeInspector } from './node-inspector';

const NODE = { id: 'n1', workspaceId: 'ws-1', type: 'Task', properties: { title: 'Inspect me', status: 'open' }, created: 't', updated: 't', deleted: null };

function handler(method: string, path: string) {
  if (method === 'GET' && path === '/v1/nodes/n1') return data(200, NODE);
  if (method === 'GET' && path === '/v1/nodes/n1/impact') return data(200, { root: 'n1', upstream: [], downstream: ['d1'], cycles: [] });
  if (method === 'GET' && path === '/v1/nodes/missing') return apiErr(404, 'NOT_FOUND', 'Node missing not found');
  return apiErr(404, 'NOT_FOUND', 'no route');
}

const mount = () => {
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <NodeInspector />
    </RuntimeProvider>,
  );
};

describe('NodeInspector', () => {
  it('loads a node by id and shows its type, properties, and impact', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Node id'), { target: { value: 'n1' } });
    expect(await screen.findByText(/Task/)).toBeTruthy();
    const textarea = (await screen.findByLabelText('Properties JSON')) as HTMLTextAreaElement;
    expect(textarea.value).toContain('Inspect me');
    expect(await screen.findByText(/downstream 1/)).toBeTruthy();
  });

  it('shows an error banner for a missing node — no crash', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Node id'), { target: { value: 'missing' } });
    expect((await screen.findByRole('alert')).textContent).toContain('NOT_FOUND');
  });

  it('flags invalid JSON on save instead of crashing', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Node id'), { target: { value: 'n1' } });
    const textarea = await screen.findByLabelText('Properties JSON');
    fireEvent.change(textarea, { target: { value: '{ not json' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText(/Invalid JSON/)).toBeTruthy();
  });
});
