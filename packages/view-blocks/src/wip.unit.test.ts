import { describe, expect, it } from 'vitest';

import type { ViewNode } from './types';
import { evaluateWip } from './wip';

const task = (id: string, status: string, assignee = 'me'): ViewNode => ({
  id,
  type: 'Task',
  properties: { status, assignee },
});

describe('evaluateWip (T024 — over-limit iff owned count > limit)', () => {
  const four = ['t1', 't2', 't3', 't4'].map((id) => task(id, 'in_progress'));

  it('warns when owned in-progress count strictly exceeds the limit (4 > 3)', () => {
    const warnings = evaluateWip(four, 'me', { limits: { in_progress: 3 } });
    expect(warnings).toEqual([{ status: 'in_progress', count: 4, limit: 3 }]);
  });

  it('does NOT warn at exactly the limit (inclusive boundary: 3 === 3)', () => {
    expect(evaluateWip(four.slice(0, 3), 'me', { limits: { in_progress: 3 } })).toEqual([]);
  });

  it('does NOT warn below the limit', () => {
    expect(evaluateWip(four.slice(0, 2), 'me', { limits: { in_progress: 3 } })).toEqual([]);
  });

  it('treats an absent limit as no-limit (no configured status ⇒ silent)', () => {
    expect(evaluateWip(four, 'me', { limits: {} })).toEqual([]);
  });

  it('treats a zero limit as no-limit (silent, not "warn on every task")', () => {
    expect(evaluateWip(four, 'me', { limits: { in_progress: 0 } })).toEqual([]);
  });

  it('treats a negative limit as no-limit (silent)', () => {
    expect(evaluateWip(four, 'me', { limits: { in_progress: -1 } })).toEqual([]);
  });

  it('only counts tasks owned by the given owner (cross-user tasks excluded)', () => {
    const mixed = [
      task('a', 'in_progress', 'me'),
      task('b', 'in_progress', 'me'),
      task('c', 'in_progress', 'other'),
      task('d', 'in_progress', 'other'),
    ];
    // Only 2 owned → no warning at limit 3.
    expect(evaluateWip(mixed, 'me', { limits: { in_progress: 3 } })).toEqual([]);
  });

  it('only evaluates configured statuses (other statuses never warn)', () => {
    const tasks = [
      ...['a', 'b', 'c', 'd', 'e'].map((id) => task(id, 'open')),
      ...['f', 'g', 'h', 'i'].map((id) => task(id, 'in_progress')),
    ];
    // open is unconfigured → ignored even though 5 > 3; in_progress 4 > 3 → warns.
    expect(evaluateWip(tasks, 'me', { limits: { in_progress: 3 } })).toEqual([
      { status: 'in_progress', count: 4, limit: 3 },
    ]);
  });

  it('clears the warning when an owned task moves out of the limited status (reactivity over input)', () => {
    const before = four;
    expect(evaluateWip(before, 'me', { limits: { in_progress: 3 } })).toHaveLength(1);
    const after = [task('t1', 'done'), ...before.slice(1)];
    expect(evaluateWip(after, 'me', { limits: { in_progress: 3 } })).toEqual([]);
  });
});
