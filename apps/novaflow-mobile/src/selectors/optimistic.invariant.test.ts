import type { QueuedMutation } from '@repo/novaflow-api-client';
import type { ViewNode } from '@repo/view-blocks';
import { describe, expect, it } from 'vitest';

import { mergeTasks, optimisticTasks } from './optimistic';

/**
 * OPTIMISTIC-DEDUP (mobile offline-first UX): an offline-created task renders instantly, but once the
 * server confirms it (same client-minted id) it must show EXACTLY ONCE — not duplicated as both a
 * "pending" card and a confirmed card. The client-minted id is the join key, so the confirmed task
 * wins over its queued twin.
 */
const createMut = (key: string, input: { type: string; id?: string; properties?: Record<string, unknown> }): QueuedMutation => ({
  key,
  spec: { kind: 'createNode', input },
  createdAt: '2026-01-01T00:00:00.000Z',
  attempts: 0,
});
const edgeMut: QueuedMutation = {
  key: 'e1',
  spec: { kind: 'createEdge', input: { from: 'a', to: 'b', type: 'depends_on' } },
  createdAt: '2026-01-01T00:00:00.000Z',
  attempts: 0,
};
const server = (id: string, props: Record<string, unknown> = {}): ViewNode => ({ id, type: 'Task', properties: props });

describe('INVARIANT OPTIMISTIC-DEDUP', () => {
  it('extracts queued Task creates, ignoring edges and non-Tasks', () => {
    const tasks = optimisticTasks([
      createMut('k1', { type: 'Task', id: 'k1', properties: { title: 'A' } }),
      createMut('k2', { type: 'Epic', id: 'k2' }),
      edgeMut,
    ]);
    expect(tasks.map((t) => t.id)).toEqual(['k1']);
    expect(tasks[0]!.pending).toBe(true);
  });

  it('falls back to the mutation key when input has no id', () => {
    expect(optimisticTasks([createMut('natural-key', { type: 'Task' })])[0]!.id).toBe('natural-key');
  });

  it('shows a queued task once (pending) when the server has not confirmed it', () => {
    const merged = mergeTasks([], [createMut('k1', { type: 'Task', id: 'k1', properties: { title: 'offline' } })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: 'k1', pending: true });
  });

  it('dedups a task that is both queued and confirmed — server wins, shown once', () => {
    const merged = mergeTasks([server('k1', { title: 'confirmed' })], [createMut('k1', { type: 'Task', id: 'k1', properties: { title: 'offline' } })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: 'k1', pending: false });
    expect(merged[0]!.properties['title']).toBe('confirmed'); // server copy wins
  });

  it('marks server tasks not-pending and appends only unconfirmed optimistic ones', () => {
    const merged = mergeTasks([server('s1')], [createMut('k1', { type: 'Task', id: 'k1' })]);
    expect(merged.map((t) => [t.id, t.pending])).toEqual([
      ['s1', false],
      ['k1', true],
    ]);
  });
});
