import { describe, expect, it } from 'vitest';
import { correlationId, toUserId, z } from './index.js';

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('correlationId', () => {
  it('returns an RFC 4122 v4 UUID', () => {
    expect(correlationId()).toMatch(UUID_V4_PATTERN);
  });

  it('returns a fresh id on every call', () => {
    const ids = new Set(Array.from({ length: 100 }, () => correlationId()));
    expect(ids.size).toBe(100);
  });
});

describe('branded ids', () => {
  it('preserves the underlying string value', () => {
    const id = toUserId('user-123');
    expect(id).toBe('user-123');
  });
});

describe('zod re-export', () => {
  it('exposes a working zod instance', () => {
    const schema = z.object({ name: z.string().min(1) });
    expect(schema.parse({ name: 'VideoMeet' })).toEqual({ name: 'VideoMeet' });
    expect(() => schema.parse({ name: '' })).toThrow();
  });
});
