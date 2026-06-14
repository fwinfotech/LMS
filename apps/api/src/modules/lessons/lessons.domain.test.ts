import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { validateBlock } from './domain/content-block';
import { assertDuration } from './domain/duration';
import { CannotEditPublishedLessonError, LessonNotPublishableError } from './domain/errors';
import { Lesson } from './domain/lesson';

const draft = () =>
  Lesson.create({
    id: 'l1',
    tenantId: 't1',
    courseId: 'c1',
    sectionId: 's1',
    position: 0,
    title: 'Lesson',
  });

describe('Duration VO', () => {
  it('accepts null and non-negative integers, rejects junk', () => {
    expect(assertDuration(null)).toBeNull();
    expect(assertDuration(30)).toBe(30);
    expect(() => assertDuration(-1)).toThrow(ValidationFailedError);
    expect(() => assertDuration(1.5)).toThrow(ValidationFailedError);
  });
});

describe('content block validation (FR-004/006)', () => {
  it('validates each kind and keeps assets as references only', () => {
    expect(() => validateBlock({ kind: 'text' })).toThrow(ValidationFailedError);
    expect(validateBlock({ kind: 'text', text: 'hi' }).text).toBe('hi');
    expect(() => validateBlock({ kind: 'video' })).toThrow(ValidationFailedError);
    expect(validateBlock({ kind: 'video', assetKey: 'asset-1' }).assetKey).toBe('asset-1');
    expect(() => validateBlock({ kind: 'embed', url: 'not-a-url' })).toThrow(ValidationFailedError);
    expect(validateBlock({ kind: 'embed', url: 'https://x.io/e' }).url).toBe('https://x.io/e');
    expect(() => validateBlock({ kind: 'sketch' })).toThrow(ValidationFailedError);
  });
});

describe('Lesson aggregate (Art. II)', () => {
  it('refuses to publish with no content', () => {
    const l = draft();
    expect(() => l.publish(new Set())).toThrow(LessonNotPublishableError);
    expect(l.published).toBe(false);
  });

  it('refuses to publish when a referenced asset is unavailable, naming it', () => {
    const l = draft();
    l.setBlocks([{ id: 'b1', input: { kind: 'video', assetKey: 'vid-1' } }]);
    try {
      l.publish(new Set(['vid-1']));
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(LessonNotPublishableError);
      expect((e as LessonNotPublishableError).unmet).toContain('asset_unavailable:vid-1');
    }
    expect(l.published).toBe(false);
  });

  it('publishes with content + available assets, and is idempotent', () => {
    const l = draft();
    l.setBlocks([{ id: 'b1', input: { kind: 'text', text: 'hello' } }]);
    l.publish(new Set());
    expect(l.published).toBe(true);
    l.publish(new Set()); // idempotent no-op
    expect(l.published).toBe(true);
  });

  it('content can only be restructured while a draft', () => {
    const l = draft();
    l.setBlocks([{ id: 'b1', input: { kind: 'text', text: 'x' } }]);
    l.publish(new Set());
    expect(() => l.setBlocks([{ id: 'b2', input: { kind: 'text', text: 'y' } }])).toThrow(
      CannotEditPublishedLessonError,
    );
  });

  it('reports referenced assets and rejects self-prerequisite', () => {
    const l = draft();
    l.setBlocks([
      { id: 'b1', input: { kind: 'video', assetKey: 'a' } },
      { id: 'b2', input: { kind: 'text', text: 't' } },
    ]);
    expect(l.referencedAssets()).toEqual(['a']);
    expect(() => l.setPrerequisites(['l1'])).toThrow(ValidationFailedError);
  });
});
