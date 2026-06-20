import { beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { SupportStaffForbiddenError } from '../domain/errors';
import type { FeedbackRecord, FeedbackRepository } from '../domain/ports';
import type { FeedbackKind } from '../domain/value-objects';
import { FeedbackService } from './feedback.service';
import { SupportPolicy } from './support.policy';

const ids = {
  uuid: (() => {
    let n = 0;
    return () => `f-${++n}`;
  })(),
};
const clock = { now: () => new Date('2026-06-20T10:00:00Z') };

class FakeFeedbackRepo implements FeedbackRepository {
  items: FeedbackRecord[] = [];
  async submit(input: {
    id: string;
    tenantId: string;
    authorId: string;
    kind: FeedbackKind;
    message: string;
    now: Date;
  }): Promise<FeedbackRecord> {
    const rec: FeedbackRecord = {
      id: input.id,
      tenantId: input.tenantId,
      authorId: input.authorId,
      kind: input.kind,
      message: input.message,
      createdAt: input.now,
    };
    this.items.push(rec);
    return rec;
  }
  async list(query: {
    tenantId: string;
    kind?: FeedbackKind;
    page: number;
    limit: number;
  }): Promise<{ items: FeedbackRecord[]; total: number }> {
    const items = this.items.filter(
      (i) => i.tenantId === query.tenantId && (!query.kind || i.kind === query.kind),
    );
    return { items, total: items.length };
  }
}

const learner: Principal = { accountId: 'l-1', tenantId: 'tenant-a', role: 'learner' };
const admin: Principal = { accountId: 'a-1', tenantId: 'tenant-a', role: 'org_admin' };

let repo: FakeFeedbackRepo;
let svc: FeedbackService;
beforeEach(() => {
  repo = new FakeFeedbackRepo();
  svc = new FeedbackService(repo, new SupportPolicy(), ids, clock);
});

describe('FeedbackService', () => {
  it('any member submits a fire-and-forget item with author + tenant (no assignee/status fields)', async () => {
    const rec = await svc.submit(learner, 'suggestion', 'add dark mode');
    expect(rec.authorId).toBe('l-1');
    expect(rec.tenantId).toBe('tenant-a');
    expect(Object.keys(rec)).toEqual([
      'id',
      'tenantId',
      'authorId',
      'kind',
      'message',
      'createdAt',
    ]);
  });

  it('staff list filters by kind; non-staff is refused', async () => {
    await svc.submit(learner, 'praise', 'great');
    await svc.submit(learner, 'complaint', 'slow');
    await expect(svc.list(learner, {})).rejects.toBeInstanceOf(SupportStaffForbiddenError);
    const all = await svc.list(admin, {});
    expect(all.total).toBe(2);
    const onlyPraise = await svc.list(admin, { kind: 'praise' });
    expect(onlyPraise.items.map((i) => i.kind)).toEqual(['praise']);
  });
});
