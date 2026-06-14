import { describe, expect, it } from 'vitest';

import { Course } from './domain/course';
import { CannotEditPublishedStructureError, CourseNotPublishableError } from './domain/errors';
import { unmetPublishRequirements } from './domain/publishability';
import { CourseSlug, slugify } from './domain/slug';

const now = new Date('2026-06-14T00:00:00Z');

const draft = (over: Partial<{ title: string; description: string }> = {}) =>
  Course.create({
    id: 'c1',
    tenantId: 't1',
    ownerId: 'o1',
    slug: 'intro',
    title: over.title ?? 'Intro to X',
    description: over.description ?? 'A solid description',
    occurredAt: now,
  });

const complete = () => {
  const c = draft();
  c.setSections([{ id: 's1', title: 'Section 1' }]);
  c.pullEvents();
  return c;
};

describe('slug', () => {
  it('slugifies arbitrary text and falls back', () => {
    expect(slugify('Hello, World!')).toBe('hello-world');
    expect(slugify('  Múltiple   Spaces ')).toContain('ltiple');
    expect(slugify('!!!')).toBe('course');
    expect(CourseSlug.fromTitle('My Great Course').value).toBe('my-great-course');
    expect(CourseSlug.create('Already Slug').value).toBe('already-slug');
  });
});

describe('publishability rule (FR-006)', () => {
  it('names every unmet requirement', () => {
    expect(unmetPublishRequirements({ title: '', description: '', sectionCount: 0 })).toEqual([
      'title',
      'description',
      'at_least_one_section',
    ]);
    expect(unmetPublishRequirements({ title: 'T', description: 'D', sectionCount: 1 })).toEqual([]);
  });
});

describe('Course aggregate lifecycle (Art. II)', () => {
  it('is created as a draft and emits CourseCreated', () => {
    const c = draft();
    expect(c.state).toBe('draft');
    expect(c.pullEvents().map((e) => e.name)).toContain('CourseCreated');
  });

  it('refuses to publish while content is missing, naming the unmet requirements', () => {
    const c = draft({ description: '' }); // no description, no sections
    c.pullEvents();
    try {
      c.publish(now);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(CourseNotPublishableError);
      expect((e as CourseNotPublishableError).unmet).toContain('at_least_one_section');
      expect((e as CourseNotPublishableError).unmet).toContain('description');
    }
    expect(c.state).toBe('draft'); // unchanged
    expect(c.pullEvents()).toHaveLength(0); // no announcement
  });

  it('publishes once the rule is satisfied and announces exactly once (FR-013 idempotent)', () => {
    const c = complete();
    c.publish(now);
    expect(c.state).toBe('published');
    expect(c.pullEvents().map((e) => e.name)).toContain('CoursePublished');
    // re-publishing is a no-op — no second announcement
    c.publish(now);
    expect(c.pullEvents()).toHaveLength(0);
  });

  it('unpublishes a published course and is idempotent', () => {
    const c = complete();
    c.publish(now);
    c.pullEvents();
    c.unpublish(now);
    expect(c.state).toBe('draft');
    expect(c.pullEvents().map((e) => e.name)).toContain('CourseUnpublished');
    c.unpublish(now);
    expect(c.pullEvents()).toHaveLength(0);
  });

  it('curriculum structure and slug can only change while a draft', () => {
    const c = complete();
    c.publish(now);
    expect(() => c.setSections([{ id: 's2', title: 'New' }])).toThrow(
      CannotEditPublishedStructureError,
    );
    expect(() => c.changeSlug('new-slug')).toThrow(CannotEditPublishedStructureError);
  });

  it('reorders sections by array position', () => {
    const c = draft();
    c.setSections([
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ]);
    c.setSections([
      { id: 'b', title: 'B' },
      { id: 'a', title: 'A' },
    ]);
    const positions = c.snapshot().sections.map((s) => `${s.id}:${s.position}`);
    expect(positions).toEqual(['b:0', 'a:1']);
  });
});
