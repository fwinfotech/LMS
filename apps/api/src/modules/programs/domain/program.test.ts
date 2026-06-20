import { describe, expect, it } from 'vitest';

import { ProgramNotPublishableError } from './errors';
import { Program } from './program';

const NOW = new Date('2026-06-20T10:00:00.000Z');

const make = (title = 'Data Track') =>
  Program.create({ id: 'p1', tenantId: 't1', ownerId: 'o1', title });

describe('051 Program aggregate', () => {
  it('starts as a draft with no members and trims the title', () => {
    const p = make('  Data Track  ');
    const s = p.snapshot();
    expect(s.lifecycleState).toBe('draft');
    expect(s.title).toBe('Data Track');
    expect(s.members).toEqual([]);
  });

  it('assigns member positions gap-free in the given order and defaults required=true', () => {
    const p = make();
    p.setMembers([{ courseId: 'c1' }, { courseId: 'c2', required: false }, { courseId: 'c3' }]);
    expect(p.snapshot().members).toEqual([
      { courseId: 'c1', position: 0, required: true },
      { courseId: 'c2', position: 1, required: false },
      { courseId: 'c3', position: 2, required: true },
    ]);
    expect(p.requiredCourseIds).toEqual(['c1', 'c3']);
  });

  it('rejects a duplicate member course id', () => {
    const p = make();
    expect(() => p.setMembers([{ courseId: 'c1' }, { courseId: 'c1' }])).toThrow(
      ProgramNotPublishableError,
    );
  });

  it('refuses to publish without a title', () => {
    const p = Program.create({ id: 'p1', tenantId: 't1', ownerId: 'o1', title: '   ' });
    p.setMembers([{ courseId: 'c1' }]);
    expect(() => p.publish(NOW)).toThrow(ProgramNotPublishableError);
  });

  it('refuses to publish without at least one member', () => {
    const p = make();
    try {
      p.publish(NOW);
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ProgramNotPublishableError);
      expect((e as ProgramNotPublishableError).unmet).toContain(
        'at least one member course is required',
      );
    }
  });

  it('publishes a titled program with members and emits exactly one ProgramPublished', () => {
    const p = make();
    p.setMembers([{ courseId: 'c1' }]);
    p.publish(NOW);
    const s = p.snapshot();
    expect(s.lifecycleState).toBe('published');
    expect(s.publishedAt).toEqual(NOW);
    const events = p.pullEvents();
    expect(events.map((e) => e.name)).toEqual(['ProgramPublished']);
    expect(events[0]?.payload).toEqual({ programId: 'p1' });
  });

  it('re-publishing an already-published program is a no-op with no second event', () => {
    const p = make();
    p.setMembers([{ courseId: 'c1' }]);
    p.publish(NOW);
    p.pullEvents(); // drain the first event
    p.publish(NOW);
    expect(p.pullEvents()).toEqual([]);
    expect(p.lifecycleState).toBe('published');
  });

  it('unpublish returns to draft and is idempotent', () => {
    const p = make();
    p.setMembers([{ courseId: 'c1' }]);
    p.publish(NOW);
    p.unpublish();
    expect(p.lifecycleState).toBe('draft');
    p.unpublish();
    expect(p.lifecycleState).toBe('draft');
  });
});
