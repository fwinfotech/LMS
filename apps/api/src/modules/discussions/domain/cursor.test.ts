import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { clampLimit, decodeCursor, encodeCursor, toPage } from './cursor';

describe('049 cursor (keyset pagination, D3/FR-003)', () => {
  it('encode → decode round-trips { createdAt, id }', () => {
    const pos = { createdAt: '2026-06-20T10:00:00.000Z', id: 'abc-123' };
    const decoded = decodeCursor(encodeCursor(pos));
    expect(decoded).toEqual(pos);
  });

  it('an empty/undefined cursor decodes to null (start of list)', () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor('')).toBeNull();
  });

  it('a malformed cursor is rejected (422)', () => {
    expect(() => decodeCursor('!!!not-base64!!!{')).toThrow(ValidationFailedError);
    expect(() => decodeCursor(Buffer.from('{"id":1}').toString('base64url'))).toThrow(
      ValidationFailedError,
    );
  });

  it('clampLimit defaults and bounds the page size to [1,100]', () => {
    expect(clampLimit(undefined)).toBe(50);
    expect(clampLimit(0)).toBe(50);
    expect(clampLimit(10)).toBe(10);
    expect(clampLimit(9999)).toBe(100);
  });

  it('toPage drops the over-fetched row and emits a nextCursor; the tail has null', () => {
    const rows = [
      { id: 'a', createdAt: new Date('2026-01-01T00:00:00Z') },
      { id: 'b', createdAt: new Date('2026-01-02T00:00:00Z') },
      { id: 'c', createdAt: new Date('2026-01-03T00:00:00Z') },
    ];
    const full = toPage(rows, 2); // over-fetched 3 for limit 2
    expect(full.items).toHaveLength(2);
    expect(full.nextCursor).not.toBeNull();
    expect(decodeCursor(full.nextCursor!)).toEqual({
      createdAt: '2026-01-02T00:00:00.000Z',
      id: 'b',
    });

    const tail = toPage(rows.slice(0, 2), 2);
    expect(tail.nextCursor).toBeNull();
  });

  it('keyset order is total under equal timestamps (id tie-break)', () => {
    const same = '2026-01-01T00:00:00.000Z';
    const c1 = encodeCursor({ createdAt: same, id: 'a' });
    const c2 = encodeCursor({ createdAt: same, id: 'b' });
    expect(c1).not.toBe(c2); // distinct positions even at the same instant
    expect(decodeCursor(c1)!.id < decodeCursor(c2)!.id).toBe(true);
  });
});
