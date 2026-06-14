import { describe, expect, it } from 'vitest';

import { ENVELOPE_VERSION, toEnvelope } from './envelope';

const event = {
  name: 'CoursePublished',
  occurredAt: new Date('2026-06-14T10:00:00.000Z'),
  payload: { courseId: 'c1' },
};

describe('event envelope', () => {
  it('builds a versioned envelope with ISO occurredAt', () => {
    const env = toEnvelope(event, { aggregateType: 'Course', aggregateId: 'c1', tenantId: 't1' });
    expect(env.envelopeVersion).toBe(ENVELOPE_VERSION);
    expect(env.eventType).toBe('CoursePublished');
    expect(env.aggregateId).toBe('c1');
    expect(env.tenantId).toBe('t1');
    expect(env.occurredAt).toBe('2026-06-14T10:00:00.000Z');
    expect(env.payload).toEqual({ courseId: 'c1' });
  });

  it('omits optional fields when absent (exactOptional-safe)', () => {
    const env = toEnvelope(event, { aggregateType: 'Course', aggregateId: 'c1' });
    expect(env).not.toHaveProperty('tenantId');
    expect(env).not.toHaveProperty('correlationId');
  });
});
