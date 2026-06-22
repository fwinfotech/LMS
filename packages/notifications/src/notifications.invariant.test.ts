import { describe, expect, it } from 'vitest';

import type { NotificationEvent, UserRules } from './rules';
import { decide } from './rules';

describe('NOTIFY: deterministic routing with quiet hours + digests', () => {
  it('batches a normal event to the digest hour', () => {
    const event: NotificationEvent = {
      id: 'evt-1',
      importance: 'normal',
      channel: 'email',
      at: '2026-06-15T07:00:00Z',
    };
    const rules: UserRules = { digest: { atHour: 9 } };
    const decision = decide(event, rules, new Date('2026-06-15T07:00:00Z'));

    expect(decision.action).toBe('batch');
    expect(decision.at).toBe('2026-06-15T09:00:00.000Z');
    expect(decision.reasons.length).toBeGreaterThan(0);
  });

  it('defers a high (non-urgent) event during quiet hours to the window end', () => {
    const event: NotificationEvent = {
      id: 'evt-2',
      importance: 'high',
      channel: 'push',
      at: '2026-06-15T23:00:00Z',
    };
    const rules: UserRules = { quietHours: { startHour: 22, endHour: 7 } };
    const decision = decide(event, rules, new Date('2026-06-15T23:00:00Z'));

    expect(decision.action).toBe('defer');
    expect(decision.at).toBe('2026-06-16T07:00:00.000Z');
  });

  it('delivers an urgent event immediately, bypassing quiet hours', () => {
    const event: NotificationEvent = {
      id: 'evt-3',
      importance: 'urgent',
      channel: 'push',
      at: '2026-06-15T23:00:00Z',
    };
    const rules: UserRules = { quietHours: { startHour: 22, endHour: 7 } };
    const now = new Date('2026-06-15T23:00:05Z');
    const decision = decide(event, rules, now);

    expect(decision.action).toBe('deliver');
    expect(decision.at).toBe('2026-06-15T23:00:05.000Z');
    expect(decision.reasons.some((r) => r.includes('bypass'))).toBe(true);
  });

  it('is deterministic for identical inputs', () => {
    const event: NotificationEvent = {
      id: 'evt-4',
      importance: 'low',
      channel: 'in_app',
      at: '2026-06-15T07:00:00Z',
    };
    const rules: UserRules = {
      digest: { atHour: 9 },
      quietHours: { startHour: 22, endHour: 7 },
      urgentBypass: true,
    };
    const now = new Date('2026-06-15T07:00:00Z');

    const first = decide(event, rules, now);
    const second = decide(event, rules, now);

    expect(first).toEqual(second);
  });
});
