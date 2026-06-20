// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { NodeInspector } from './node-inspector';

const node = (id: string, title: string, createdBy: string | null = 'acc-1') => ({
  id,
  workspaceId: 'ws-1',
  type: 'Task',
  properties: { title, status: 'open' },
  createdBy,
  created: 't',
  updated: 't',
  deleted: null,
});

const effPerm = (level: string, kind = 'role-default'): HttpResponseLike =>
  data(200, { level, explanation: [{ kind, level }] });

const impact = (root: string, upstream: string[], downstream: string[], cycles: string[][] = []): HttpResponseLike =>
  data(200, { root, upstream, downstream, cycles });

/** A graph: n1 ↑ {u1,u2}, ↓ {d1}; d1 ↑ {n1}; c1/c2 form a cycle; missing 404s. */
function handler(method: string, path: string): HttpResponseLike {
  if (method === 'GET' && path === '/v1/nodes/n1') return data(200, node('n1', 'Root'));
  if (method === 'GET' && path === '/v1/nodes/n1/effective-permission') return effPerm('admin', 'ownership');
  if (method === 'GET' && path === '/v1/nodes/n1/impact') return impact('n1', ['u1', 'u2'], ['d1']);
  if (method === 'GET' && path === '/v1/nodes/d1') return data(200, node('d1', 'Downstream node'));
  if (method === 'GET' && path === '/v1/nodes/d1/impact') return impact('d1', ['n1'], []);
  if (method === 'GET' && path === '/v1/nodes/iso') return data(200, node('iso', 'Isolated'));
  if (method === 'GET' && path === '/v1/nodes/iso/impact') return impact('iso', [], []);
  if (method === 'GET' && path === '/v1/nodes/cy') return data(200, node('cy', 'In cycle'));
  if (method === 'GET' && path === '/v1/nodes/cy/impact') return impact('cy', ['c2'], ['c3'], [['c1', 'c2']]);
  if (method === 'GET' && path === '/v1/nodes/missing') return apiErr(404, 'NOT_FOUND', 'Node missing not found');
  if (method === 'GET' && path.endsWith('/effective-permission')) return effPerm('read');
  // 050 collaboration surfaces embedded in the inspector — answer their reads with empty sets so the
  // panel renders cleanly (no error banner) in these focused node-CRUD tests.
  if (method === 'GET' && path.endsWith('/comments')) return data(200, []);
  if (method === 'GET' && path.endsWith('/reactions')) return data(200, []);
  if (method === 'GET' && path === '/v1/subscriptions') return data(200, []);
  return apiErr(404, 'NOT_FOUND', 'no route');
}

const mount = () => {
  render(
    <RuntimeProvider runtime={runtimeWith(routeTransport(handler))}>
      <NodeInspector />
    </RuntimeProvider>,
  );
};

const inspect = (id: string) => fireEvent.change(screen.getByLabelText('Node id'), { target: { value: id } });

describe('NodeInspector', () => {
  it('loads a node by id and shows its type and properties', async () => {
    mount();
    inspect('n1');
    expect(await screen.findByText(/Task/)).toBeTruthy();
    const textarea = (await screen.findByLabelText('Properties JSON')) as HTMLTextAreaElement;
    expect(textarea.value).toContain('Root');
  });

  // 056 (FR-002/FR-021/FR-027): the inspector shows the recorded creator and the effective-level
  // affordance from API data — never derived from the client role.
  it('renders the recorded creator and the effective-level affordance from API data', async () => {
    mount();
    inspect('n1');
    expect((await screen.findByLabelText('Creator')).textContent).toContain('acc-1');
    const access = await screen.findByLabelText('Your access');
    expect(access.textContent).toContain('you can: admin'); // from the server preview, not the role
    expect(access.textContent).toContain('ownership');
  });

  it('exposes a Share/Grant control wired to the grant API', async () => {
    mount();
    inspect('n1');
    expect(await screen.findByLabelText('Grant subject')).toBeTruthy();
    expect(screen.getByLabelText('Grant level')).toBeTruthy();
    expect(screen.getByText('Share')).toBeTruthy();
  });

  it('shows an error banner for a missing node — no crash', async () => {
    mount();
    inspect('missing');
    expect((await screen.findByRole('alert')).textContent).toContain('NOT_FOUND');
  });

  it('flags invalid JSON on save instead of crashing', async () => {
    mount();
    inspect('n1');
    const textarea = await screen.findByLabelText('Properties JSON');
    fireEvent.change(textarea, { target: { value: '{ not json' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText(/Invalid JSON/)).toBeTruthy();
  });

  // US3 — T021: clickable upstream/downstream + re-target.
  it('renders upstream and downstream ids as individually clickable items (not just counts)', async () => {
    mount();
    inspect('n1');
    expect(await screen.findByText('Upstream (2)')).toBeTruthy();
    expect(screen.getByText('Downstream (1)')).toBeTruthy();
    expect(screen.getByLabelText('Go to u1')).toBeTruthy();
    expect(screen.getByLabelText('Go to u2')).toBeTruthy();
    expect(screen.getByLabelText('Go to d1')).toBeTruthy();
  });

  it('clicking an impact item re-targets the inspector to that node and shows its impact', async () => {
    mount();
    inspect('n1');
    fireEvent.click(await screen.findByLabelText('Go to d1'));
    // Re-targeted to d1: its properties and its own impact (upstream n1) render.
    const textarea = (await screen.findByLabelText('Properties JSON')) as HTMLTextAreaElement;
    expect(textarea.value).toContain('Downstream node');
    expect(await screen.findByLabelText('Go to n1')).toBeTruthy();
  });

  // US3 — T022: cycles, empty, not-found, large fan-out.
  it('distinguishes cycle members and does not loop infinitely when traversing them', async () => {
    mount();
    inspect('cy');
    const cycleItem = await screen.findByLabelText('Go to c2');
    expect(cycleItem.textContent).toContain('cycle');
    // A plain (non-cycle) neighbour is not marked.
    expect(screen.getByLabelText('Go to c3').textContent).not.toContain('cycle');
    expect(await screen.findByText(/dependency cycle/)).toBeTruthy();
    // Traversal is single-hop and user-driven — clicking re-targets without recursion/looping.
    fireEvent.click(cycleItem);
    expect(await screen.findByLabelText('Node id')).toBeTruthy();
  });

  it('shows an explicit empty state when a node has no dependencies', async () => {
    mount();
    inspect('iso');
    expect(await screen.findByText(/No dependencies/)).toBeTruthy();
    expect(screen.queryByText('Upstream (0)')).toBeNull();
  });

  it('shows a not-found state when navigating to a missing node, not a crash', async () => {
    mount();
    inspect('n1');
    fireEvent.change(screen.getByLabelText('Node id'), { target: { value: 'missing' } });
    expect((await screen.findByRole('alert')).textContent).toContain('NOT_FOUND');
  });

  // 050: the inspector embeds the collaboration surface (follow toggle, reactions, comment thread).
  it('embeds the collaboration surface (follow / reactions / comments) for a loaded node', async () => {
    mount();
    inspect('n1');
    expect(await screen.findByLabelText('Collaboration')).toBeTruthy();
    expect(screen.getByLabelText('Follow')).toBeTruthy();
    expect(await screen.findByTestId('reaction-bar')).toBeTruthy();
    expect(await screen.findByTestId('comment-thread')).toBeTruthy();
  });

  it('renders a large fan-out navigably (hundreds of clickable ids)', async () => {
    const big = Array.from({ length: 250 }, (_, i) => `n${i}`);
    render(
      <RuntimeProvider
        runtime={runtimeWith(
          routeTransport((method, path) => {
            if (method === 'GET' && path === '/v1/nodes/big') return data(200, node('big', 'Big'));
            if (method === 'GET' && path === '/v1/nodes/big/impact') return impact('big', big, []);
            return apiErr(404, 'NOT_FOUND', 'no route');
          }),
        )}
      >
        <NodeInspector />
      </RuntimeProvider>,
    );
    fireEvent.change(screen.getByLabelText('Node id'), { target: { value: 'big' } });
    expect(await screen.findByText('Upstream (250)')).toBeTruthy();
    expect(screen.getByLabelText('Go to n0')).toBeTruthy();
    expect(screen.getByLabelText('Go to n249')).toBeTruthy();
  });
});
