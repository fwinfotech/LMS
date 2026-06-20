import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import {
  InvalidTicketTransitionError,
  TicketForbiddenError,
  TicketNotFoundError,
} from '../domain/errors';
import type {
  AddReplyInput,
  MyTicketRow,
  QueueQuery,
  QueueRow,
  StaffMutationContext,
  SupportNotifierPort,
  TicketNotification,
  TicketRecord,
  TicketReplyRecord,
  TicketRepository,
} from '../domain/ports';
import type { TicketStatus } from '../domain/ticket-status';
import { SupportPolicy } from './support.policy';
import { TicketsService } from './tickets.service';

const ids = {
  uuid: (() => {
    let n = 0;
    return () => `id-${++n}`;
  })(),
};
const clock = { now: () => new Date('2026-06-20T10:00:00Z') };

class FakeTicketRepo implements TicketRepository {
  tickets = new Map<string, TicketRecord>();
  replies: TicketReplyRecord[] = [];

  seed(t: TicketRecord) {
    this.tickets.set(t.id, t);
  }
  async open(input: {
    id: string;
    tenantId: string;
    requesterId: string;
    subject: string;
    description: string;
    category: TicketRecord['category'];
    now: Date;
  }): Promise<TicketRecord> {
    const t: TicketRecord = {
      ...input,
      status: 'new',
      assigneeId: null,
      openedAt: input.now,
      lastActivityAt: input.now,
    };
    this.tickets.set(t.id, t);
    return t;
  }
  async findById(tenantId: string, id: string): Promise<TicketRecord | null> {
    const t = this.tickets.get(id);
    return t && t.tenantId === tenantId ? t : null;
  }
  async listMine(): Promise<{ items: MyTicketRow[]; total: number }> {
    return { items: [], total: 0 };
  }
  async listReplies(_t: string, ticketId: string): Promise<TicketReplyRecord[]> {
    return this.replies.filter((r) => r.ticketId === ticketId);
  }
  async addReply(input: AddReplyInput): Promise<TicketReplyRecord> {
    const reply: TicketReplyRecord = {
      id: input.id,
      tenantId: input.tenantId,
      ticketId: input.ticketId,
      authorId: input.authorId,
      authorRole: input.authorRole,
      body: input.body,
      createdAt: input.now,
    };
    this.replies.push(reply);
    if (input.newStatus) {
      const t = this.tickets.get(input.ticketId);
      if (t) this.tickets.set(t.id, { ...t, status: input.newStatus, lastActivityAt: input.now });
    }
    return reply;
  }
  async listQueue(_q: QueueQuery): Promise<{ items: QueueRow[]; total: number }> {
    return { items: [], total: 0 };
  }
  async assign(ctx: StaffMutationContext, assigneeId: string | null): Promise<TicketRecord> {
    const t = this.tickets.get(ctx.ticketId)!;
    const updated = { ...t, assigneeId, lastActivityAt: ctx.now };
    this.tickets.set(t.id, updated);
    return updated;
  }
  async changeStatus(ctx: StaffMutationContext, to: TicketStatus): Promise<TicketRecord> {
    const t = this.tickets.get(ctx.ticketId)!;
    const updated = { ...t, status: to, lastActivityAt: ctx.now };
    this.tickets.set(t.id, updated);
    return updated;
  }
}

class FakeNotifier implements SupportNotifierPort {
  calls: TicketNotification[] = [];
  async notifyTicketUpdate(n: TicketNotification): Promise<void> {
    this.calls.push(n);
  }
}

const auditCalls: AuditRecord[] = [];
const audit: AuditRecordPort = {
  record: async (r) => {
    auditCalls.push(r);
  },
};

const learner: Principal = { accountId: 'req-1', tenantId: 'tenant-a', role: 'learner' };
const otherLearner: Principal = { accountId: 'req-2', tenantId: 'tenant-a', role: 'learner' };
const admin: Principal = { accountId: 'agent-1', tenantId: 'tenant-a', role: 'org_admin' };

const ticketOf = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  id: 't-1',
  tenantId: 'tenant-a',
  requesterId: 'req-1',
  subject: 'help',
  description: 'stuck',
  category: 'technical',
  status: 'new',
  assigneeId: null,
  openedAt: new Date('2026-06-20T09:00:00Z'),
  lastActivityAt: new Date('2026-06-20T09:00:00Z'),
  ...over,
});

let repo: FakeTicketRepo;
let notifier: FakeNotifier;
let svc: TicketsService;

beforeEach(() => {
  repo = new FakeTicketRepo();
  notifier = new FakeNotifier();
  auditCalls.length = 0;
  svc = new TicketsService(repo, new SupportPolicy(), notifier, ids, clock, audit);
});

describe('TicketsService.open', () => {
  it('opens a ticket owned by the requester, status new', async () => {
    const t = await svc.open(learner, { subject: 's', description: 'd', category: 'account' });
    expect(t.requesterId).toBe('req-1');
    expect(t.status).toBe('new');
  });
});

describe('TicketsService.readThread access', () => {
  it('lets the requester read their own ticket', async () => {
    repo.seed(ticketOf());
    const res = await svc.readThread(learner, 't-1');
    expect(res.ticket.id).toBe('t-1');
  });

  it('refuses a different non-staff member (TicketForbiddenError)', async () => {
    repo.seed(ticketOf());
    await expect(svc.readThread(otherLearner, 't-1')).rejects.toBeInstanceOf(TicketForbiddenError);
  });

  it('lets staff read any org ticket', async () => {
    repo.seed(ticketOf());
    const res = await svc.readThread(admin, 't-1');
    expect(res.ticket.id).toBe('t-1');
  });

  it('404 for a missing ticket', async () => {
    await expect(svc.readThread(learner, 'nope')).rejects.toBeInstanceOf(TicketNotFoundError);
  });
});

describe('TicketsService.reply', () => {
  it('requester reply on a resolved ticket re-opens it (resolved->open)', async () => {
    repo.seed(ticketOf({ status: 'resolved' }));
    await svc.reply(learner, 't-1', 'still broken');
    expect(repo.tickets.get('t-1')!.status).toBe('open');
    expect(notifier.calls).toHaveLength(0); // requester reply does not notify
    expect(auditCalls).toHaveLength(0);
  });

  it('refuses a non-owner non-staff reply', async () => {
    repo.seed(ticketOf());
    await expect(svc.reply(otherLearner, 't-1', 'hi')).rejects.toBeInstanceOf(TicketForbiddenError);
  });

  it('a staff reply notifies the requester + writes an audit record', async () => {
    repo.seed(ticketOf({ status: 'open' }));
    const reply = await svc.reply(admin, 't-1', 'we are on it');
    expect(reply.authorRole).toBe('staff');
    expect(notifier.calls).toEqual([
      { tenantId: 'tenant-a', recipientId: 'req-1', ticketId: 't-1', changeKind: 'reply' },
    ]);
    expect(auditCalls.map((a) => a.action)).toContain('support.ticket.replied');
  });
});

describe('TicketsService.assign', () => {
  it('staff assigns; notifies + audits', async () => {
    repo.seed(ticketOf());
    const updated = await svc.assign(admin, 't-1', 'agent-9');
    expect(updated.assigneeId).toBe('agent-9');
    expect(notifier.calls[0]).toMatchObject({ changeKind: 'assigned', recipientId: 'req-1' });
    expect(auditCalls.map((a) => a.action)).toContain('support.ticket.assigned');
  });

  it('non-staff cannot assign', async () => {
    repo.seed(ticketOf());
    await expect(svc.assign(learner, 't-1', 'agent-9')).rejects.toThrow();
  });
});

describe('TicketsService.changeStatus', () => {
  it('valid transition succeeds + notifies with toStatus + audits', async () => {
    repo.seed(ticketOf({ status: 'open' }));
    const updated = await svc.changeStatus(admin, 't-1', 'resolved');
    expect(updated.status).toBe('resolved');
    expect(notifier.calls[0]).toMatchObject({ changeKind: 'status', toStatus: 'resolved' });
    expect(auditCalls.map((a) => a.action)).toContain('support.ticket.status_changed');
  });

  it('invalid transition raises InvalidTicketTransitionError and does NOT notify/audit', async () => {
    repo.seed(ticketOf({ status: 'closed' }));
    await expect(svc.changeStatus(admin, 't-1', 'resolved')).rejects.toBeInstanceOf(
      InvalidTicketTransitionError,
    );
    expect(notifier.calls).toHaveLength(0);
    expect(auditCalls).toHaveLength(0);
  });

  it('a closed ticket is never silently re-opened to a non-open status by status change', async () => {
    repo.seed(ticketOf({ status: 'closed' }));
    for (const to of ['new', 'pending', 'resolved', 'closed'] as TicketStatus[]) {
      await expect(svc.changeStatus(admin, 't-1', to)).rejects.toBeInstanceOf(
        InvalidTicketTransitionError,
      );
    }
    // only the explicit staff closed->open is allowed
    const reopened = await svc.changeStatus(admin, 't-1', 'open');
    expect(reopened.status).toBe('open');
  });
});
