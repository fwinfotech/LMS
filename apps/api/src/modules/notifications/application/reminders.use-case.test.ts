import { describe, expect, it } from 'vitest';

import type {
  ReminderScheduleRecord,
  ReminderScheduleRepositoryPort,
  ReminderSourcePort,
} from '../domain/ports';
import { FireDueReminders, ScheduleReminders } from './reminders.use-case';

const ids = {
  uuid: (() => {
    let n = 0;
    return () => `id-${++n}`;
  })(),
};

describe('033 ScheduleReminders (lead-time planning, clock injected)', () => {
  it('plans exactly two rows (24h + 1h) per (recipient, assessment) at the right fireAt', async () => {
    const now = new Date('2026-06-19T00:00:00.000Z');
    const due = new Date('2026-06-20T12:00:00.000Z');
    const planned: Array<{ leadTime: string; fireAt: Date }> = [];
    const source: ReminderSourcePort = {
      upcoming: async () => [{ tenantId: 't', assessmentId: 'a1', dueAt: due, recipientId: 'r1' }],
    };
    const repo: ReminderScheduleRepositoryPort = {
      plan: async (rows) => {
        planned.push(...rows.map((r) => ({ leadTime: r.leadTime, fireAt: r.fireAt })));
      },
      claimDue: async () => [],
      markFired: async () => {},
    };
    const uc = new ScheduleReminders(source, repo, ids, { now: () => now });
    const { planned: count } = await uc.plan();
    expect(count).toBe(2);
    const h24 = planned.find((p) => p.leadTime === 'h24');
    const h1 = planned.find((p) => p.leadTime === 'h1');
    expect(h24?.fireAt.toISOString()).toBe('2026-06-19T12:00:00.000Z');
    expect(h1?.fireAt.toISOString()).toBe('2026-06-20T11:00:00.000Z');
  });

  it('skips a lead time whose fireAt is already in the past', async () => {
    const now = new Date('2026-06-20T10:30:00.000Z'); // past the 24h lead (prev-day 12:00), before the 1h lead (11:00)
    const due = new Date('2026-06-20T12:00:00.000Z');
    const planned: string[] = [];
    const source: ReminderSourcePort = {
      upcoming: async () => [{ tenantId: 't', assessmentId: 'a1', dueAt: due, recipientId: 'r1' }],
    };
    const repo: ReminderScheduleRepositoryPort = {
      plan: async (rows) => {
        planned.push(...rows.map((r) => r.leadTime));
      },
      claimDue: async () => [],
      markFired: async () => {},
    };
    await new ScheduleReminders(source, repo, ids, { now: () => now }).plan();
    expect(planned).toEqual(['h1']); // only the 1h reminder is still in the future
  });
});

describe('033 FireDueReminders (fires once, INV-6)', () => {
  it('fires each claimed reminder once and stamps firedAt', async () => {
    const now = new Date('2026-06-20T11:00:00.000Z');
    const due: ReminderScheduleRecord = {
      id: 'rs-1',
      tenantId: 't',
      recipientId: 'r1',
      assessmentId: 'a1',
      dueAt: new Date('2026-06-20T12:00:00.000Z'),
      leadTime: 'h1',
      fireAt: now,
      firedAt: null,
    };
    let claimed = false;
    const fired: string[] = [];
    const repo: ReminderScheduleRepositoryPort = {
      plan: async () => {},
      claimDue: async () => {
        if (claimed) return []; // a re-claim returns nothing (already fired) — INV-6
        claimed = true;
        return [due];
      },
      markFired: async (id) => {
        fired.push(id);
      },
    };
    const handled: string[] = [];
    const handle = {
      handle: async (_t: string, sourceEventId: string) => {
        handled.push(sourceEventId);
      },
    } as unknown as ConstructorParameters<typeof FireDueReminders>[1];

    const uc = new FireDueReminders(repo, handle, { now: () => now });
    expect((await uc.fire()).fired).toBe(1);
    expect(fired).toEqual(['rs-1']);
    expect(handled[0]).toBe('reminder:a1:h1:r1'); // deterministic sourceEventId
    // a second tick claims nothing (already fired) — no double-notify.
    expect((await uc.fire()).fired).toBe(0);
  });
});
