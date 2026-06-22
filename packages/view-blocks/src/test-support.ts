import type { ViewNode } from './types';

/** Build a ViewNode fixture. */
export const n = (id: string, type: string, properties: Record<string, unknown> = {}): ViewNode => ({
  id,
  type,
  properties,
});

/** A mixed fixture exercising every bucket: known/unknown/missing group, in/out/undated. */
export const SAMPLE: ViewNode[] = [
  n('t1', 'Task', { status: 'open', due: '2026-06-03' }),
  n('t2', 'Task', { status: 'in_progress', due: '2026-06-20', start: '2026-06-10' }),
  n('t3', 'Task', { status: 'done', due: '2026-05-30' }), // dated, outside June
  n('t4', 'Task', { status: 'open' }), // undated
  n('t5', 'Task', { status: 'weird' }), // unknown group value, undated
  n('t6', 'Epic', { due: '2026-06-15' }), // missing status -> unassigned; dated in month
  n('t7', 'Task', { status: 'done', due: '2026-07-01' }), // dated, outside June
];
