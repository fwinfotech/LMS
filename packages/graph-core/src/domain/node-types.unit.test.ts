import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { NodeTypeRegistry } from './node-types';

describe('NodeTypeRegistry.validate', () => {
  const reg = new NodeTypeRegistry();

  it('applies defaults (Task.status → open)', () => {
    expect(reg.validate('Task', { title: 'Ship' })).toEqual({ title: 'Ship', status: 'open' });
  });

  it('rejects a missing required property', () => {
    expect(() => reg.validate('Task', {})).toThrow(ValidationFailedError);
    try {
      reg.validate('Task', {});
    } catch (err) {
      expect((err as ValidationFailedError).details).toEqual({ errors: { title: 'required' } });
    }
  });

  it('rejects an out-of-enum value', () => {
    expect(() => reg.validate('Task', { title: 'x', status: 'bogus' })).toThrow(
      ValidationFailedError,
    );
  });

  it('passes through custom/unknown properties', () => {
    expect(reg.validate('Task', { title: 'x', sprint: 'S1' })).toMatchObject({ sprint: 'S1' });
  });

  it('throws on an unknown node type', () => {
    expect(() => reg.validate('Nope', {})).toThrow(/Unknown node type/);
  });

  it('supports registering a custom type', () => {
    reg.register({ name: 'Risk', properties: { level: { type: 'enum', enum: ['low', 'high'] } } });
    expect(reg.has('Risk')).toBe(true);
    expect(reg.validate('Risk', { level: 'high' })).toEqual({ level: 'high' });
  });

  // 046 T007: Sprint is registered as a system node type with name/start/end (FR-023).
  it('resolves the Sprint type with name/start/end from the registry', () => {
    expect(reg.has('Sprint')).toBe(true);
    const out = reg.validate('Sprint', {
      name: 'Sprint 12',
      start: '2026-06-01T00:00:00.000Z',
      end: '2026-06-14T00:00:00.000Z',
    });
    expect(out).toEqual({
      name: 'Sprint 12',
      start: '2026-06-01T00:00:00.000Z',
      end: '2026-06-14T00:00:00.000Z',
    });
  });

  it('requires Sprint.name and validates start/end as ISO dates', () => {
    expect(() => reg.validate('Sprint', {})).toThrow(ValidationFailedError);
    expect(() => reg.validate('Sprint', { name: 'S', start: 'not-a-date' })).toThrow(
      ValidationFailedError,
    );
  });

  // 046 T007: registering Sprint must not disturb the existing system types.
  it('leaves existing system types (Task/Goal) unchanged', () => {
    expect(reg.validate('Task', { title: 'x' })).toEqual({ title: 'x', status: 'open' });
    expect(reg.validate('Goal', { title: 'g' })).toEqual({ title: 'g', progress: 0 });
  });
});

describe('node-types: 050 Comment registration', () => {
  const reg = new NodeTypeRegistry();

  it('validates a Comment with resolved/bodyDocId/parentId and defaults resolved=false', () => {
    expect(reg.has('Comment')).toBe(true);
    expect(reg.validate('Comment', { bodyDocId: 'doc-1' })).toEqual({
      resolved: false,
      bodyDocId: 'doc-1',
    });
  });

  it('accepts an explicit resolved flag and a parentId', () => {
    expect(reg.validate('Comment', { resolved: true, bodyDocId: 'd', parentId: 'p' })).toEqual({
      resolved: true,
      bodyDocId: 'd',
      parentId: 'p',
    });
  });

  it('rejects a non-boolean resolved marker (never a 500 on bad input)', () => {
    expect(() => reg.validate('Comment', { resolved: 'yes' as unknown as boolean })).toThrow(
      ValidationFailedError,
    );
  });

  it('leaves existing system types unchanged after the Comment registration', () => {
    expect(reg.validate('Task', { title: 'x' })).toEqual({ title: 'x', status: 'open' });
  });
});

describe('node-types: 051 notification registration (T004)', () => {
  const reg = new NodeTypeRegistry();

  it('registers `notification` as a system node type', () => {
    expect(reg.has('notification')).toBe(true);
  });

  it('defaults status → pending, importance → normal, channel → in_app', () => {
    expect(reg.validate('notification', { recipientId: 'r1', kind: 'mention' })).toEqual({
      recipientId: 'r1',
      kind: 'mention',
      status: 'pending',
      importance: 'normal',
      channel: 'in_app',
    });
  });

  it('requires recipientId + kind (never a 500 on bad input)', () => {
    expect(() => reg.validate('notification', {})).toThrow(ValidationFailedError);
  });

  it('passes the reasons[] trace through as json and accepts the routing action', () => {
    const out = reg.validate('notification', {
      recipientId: 'r1',
      kind: 'mention',
      action: 'defer',
      reasons: ['quiet hours: deferred to window end'],
      scheduledFor: '2026-06-21T07:00:00.000Z',
    });
    expect(out['action']).toBe('defer');
    expect(out['reasons']).toEqual(['quiet hours: deferred to window end']);
  });

  it('rejects an out-of-enum status (no silent corruption of lifecycle state)', () => {
    expect(() =>
      reg.validate('notification', { recipientId: 'r1', kind: 'mention', status: 'bogus' }),
    ).toThrow(ValidationFailedError);
  });
});

describe('node-types: 054 TimeEntry registration (T007)', () => {
  const reg = new NodeTypeRegistry();

  it('resolves TimeEntry with start/end/duration and defaults source → manual', () => {
    expect(reg.has('TimeEntry')).toBe(true);
    expect(
      reg.validate('TimeEntry', {
        startedAt: '2026-06-20T09:00:00.000Z',
        endedAt: '2026-06-20T09:25:00.000Z',
        durationSeconds: 1500,
      }),
    ).toEqual({
      startedAt: '2026-06-20T09:00:00.000Z',
      endedAt: '2026-06-20T09:25:00.000Z',
      durationSeconds: 1500,
      source: 'manual',
    });
  });

  it('requires start/end/duration and validates source enum + ISO dates', () => {
    expect(() => reg.validate('TimeEntry', {})).toThrow(ValidationFailedError);
    expect(() =>
      reg.validate('TimeEntry', {
        startedAt: 'nope',
        endedAt: '2026-06-20T09:25:00.000Z',
        durationSeconds: 1500,
      }),
    ).toThrow(ValidationFailedError);
    expect(() =>
      reg.validate('TimeEntry', {
        startedAt: '2026-06-20T09:00:00.000Z',
        endedAt: '2026-06-20T09:25:00.000Z',
        durationSeconds: 1500,
        source: 'bogus',
      }),
    ).toThrow(ValidationFailedError);
  });
});
