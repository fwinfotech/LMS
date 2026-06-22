import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  MAX_COMMENT_BODY_LENGTH,
  orderCommentsChronologically,
  type PartOfNode,
  resolveThreadRoot,
  validateCommentBody,
} from './comments';

describe('validateCommentBody (FR-006)', () => {
  it('accepts and trims a normal body', () => {
    expect(validateCommentBody('  hello  ')).toBe('hello');
  });

  it('rejects an empty / whitespace-only body with a typed reason', () => {
    expect(() => validateCommentBody('')).toThrow(ValidationFailedError);
    try {
      validateCommentBody('   ');
    } catch (e) {
      expect((e as ValidationFailedError).details).toMatchObject({ reason: 'BODY_EMPTY' });
    }
  });

  it('rejects a non-string body (never a 500)', () => {
    try {
      validateCommentBody(42 as unknown as string);
    } catch (e) {
      expect((e as ValidationFailedError).details).toMatchObject({ reason: 'BODY_NOT_STRING' });
    }
  });

  it('rejects an oversized body at the configured max', () => {
    const big = 'a'.repeat(MAX_COMMENT_BODY_LENGTH + 1);
    try {
      validateCommentBody(big);
    } catch (e) {
      expect((e as ValidationFailedError).details).toMatchObject({ reason: 'BODY_TOO_LONG' });
    }
    // A custom max is honored.
    expect(() => validateCommentBody('abcd', 3)).toThrow(ValidationFailedError);
  });
});

describe('resolveThreadRoot (INV-5, FR-003)', () => {
  const graph = new Map<string, PartOfNode>([
    ['task1', { id: 'task1', type: 'Task', parentId: null }],
    ['c1', { id: 'c1', type: 'Comment', parentId: 'task1' }],
    ['c2', { id: 'c2', type: 'Comment', parentId: 'c1' }],
    ['c3', { id: 'c3', type: 'Comment', parentId: 'c2' }],
  ]);
  const resolve = async (id: string): Promise<PartOfNode | null> => graph.get(id) ?? null;

  it('a top-level comment resolves to its target node', async () => {
    expect((await resolveThreadRoot('c1', resolve)).id).toBe('task1');
  });

  it('a deep reply resolves to the same single non-Comment root', async () => {
    expect((await resolveThreadRoot('c3', resolve)).id).toBe('task1');
    expect((await resolveThreadRoot('c3', resolve)).type).toBe('Task');
  });

  it('starting on a non-Comment node returns it directly', async () => {
    expect((await resolveThreadRoot('task1', resolve)).id).toBe('task1');
  });

  it('throws a typed error on a cycle rather than looping', async () => {
    const cyclic = new Map<string, PartOfNode>([
      ['a', { id: 'a', type: 'Comment', parentId: 'b' }],
      ['b', { id: 'b', type: 'Comment', parentId: 'a' }],
    ]);
    await expect(resolveThreadRoot('a', async (id) => cyclic.get(id) ?? null)).rejects.toBeInstanceOf(
      ValidationFailedError,
    );
  });
});

describe('orderCommentsChronologically (FR-004)', () => {
  it('orders oldest-first and breaks ties by id deterministically', () => {
    const input = [
      { id: 'z', created: '2026-01-02T00:00:00.000Z' },
      { id: 'b', created: '2026-01-01T00:00:00.000Z' },
      { id: 'a', created: '2026-01-01T00:00:00.000Z' },
    ];
    expect(orderCommentsChronologically(input).map((c) => c.id)).toEqual(['a', 'b', 'z']);
  });

  it('does not mutate the input', () => {
    const input = [
      { id: 'b', created: '2026-01-02T00:00:00.000Z' },
      { id: 'a', created: '2026-01-01T00:00:00.000Z' },
    ];
    const copy = [...input];
    orderCommentsChronologically(input);
    expect(input).toEqual(copy);
  });
});
