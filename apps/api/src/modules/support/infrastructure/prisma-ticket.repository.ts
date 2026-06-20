import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { DomainEvent } from '@repo/shared-kernel';

import type {
  AddReplyInput,
  MyTicketRow,
  OpenTicketInput,
  QueueQuery,
  QueueRow,
  StaffMutationContext,
  TicketRecord,
  TicketReplyRecord,
  TicketRepository,
} from '../domain/ports';
import type { TicketStatus } from '../domain/ticket-status';
import type { TicketCategory } from '../domain/value-objects';

const db = () => getClient('primary');

interface TicketRow {
  id: string;
  tenantId: string;
  requesterId: string;
  subject: string;
  description: string;
  category: string;
  status: string;
  assigneeId: string | null;
  openedAt: Date;
  lastActivityAt: Date;
}

const toRecord = (r: TicketRow): TicketRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  requesterId: r.requesterId,
  subject: r.subject,
  description: r.description,
  category: r.category as TicketCategory,
  status: r.status as TicketStatus,
  assigneeId: r.assigneeId,
  openedAt: r.openedAt,
  lastActivityAt: r.lastActivityAt,
});

/**
 * `TicketUpdated` is the forward-compatibility outbox event for 033's outbox→notification subscriber
 * (single owner = this feature). Ids only — never the reply body or requester PII (Art. XIV).
 */
const ticketUpdatedEvent = (
  occurredAt: Date,
  tenantId: string,
  payload: {
    ticketId: string;
    requesterId: string;
    changeKind: 'reply' | 'assigned' | 'status';
    toStatus?: TicketStatus;
    assigneeId?: string | null;
  },
): DomainEvent => ({ name: 'TicketUpdated', occurredAt, tenantId, payload });

@Injectable()
export class PrismaTicketRepository implements TicketRepository {
  async open(input: OpenTicketInput): Promise<TicketRecord> {
    const row = await db().supportTicket.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        requesterId: input.requesterId,
        subject: input.subject,
        description: input.description,
        category: input.category,
        status: 'new',
        openedAt: input.now,
        lastActivityAt: input.now,
      },
    });
    return toRecord(row);
  }

  async findById(tenantId: string, id: string): Promise<TicketRecord | null> {
    const row = await db().supportTicket.findFirst({ where: { id, tenantId, deletedAt: null } });
    return row ? toRecord(row) : null;
  }

  async listMine(
    tenantId: string,
    requesterId: string,
    opts: { status?: TicketStatus; page: number; limit: number },
  ): Promise<{ items: MyTicketRow[]; total: number }> {
    const where = {
      tenantId,
      requesterId,
      deletedAt: null,
      ...(opts.status ? { status: opts.status } : {}),
    };
    const [rows, total] = await Promise.all([
      db().supportTicket.findMany({
        where,
        orderBy: { lastActivityAt: 'desc' },
        skip: (opts.page - 1) * opts.limit,
        take: opts.limit,
      }),
      db().supportTicket.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        subject: r.subject,
        category: r.category as TicketCategory,
        status: r.status as TicketStatus,
        lastActivityAt: r.lastActivityAt,
      })),
      total,
    };
  }

  async listReplies(tenantId: string, ticketId: string): Promise<TicketReplyRecord[]> {
    const rows = await db().ticketReply.findMany({
      where: { tenantId, ticketId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      ticketId: r.ticketId,
      authorId: r.authorId,
      authorRole: r.authorRole as 'requester' | 'staff',
      body: r.body,
      createdAt: r.createdAt,
    }));
  }

  async addReply(input: AddReplyInput): Promise<TicketReplyRecord> {
    return db().$transaction(async (tx) => {
      const row = await tx.ticketReply.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          ticketId: input.ticketId,
          authorId: input.authorId,
          authorRole: input.authorRole,
          body: input.body,
          createdAt: input.now,
        },
      });
      await tx.supportTicket.updateMany({
        where: { id: input.ticketId, tenantId: input.tenantId },
        data: {
          lastActivityAt: input.now,
          ...(input.newStatus ? { status: input.newStatus } : {}),
        },
      });
      if (input.staffAction) {
        const ticket = await tx.supportTicket.findFirst({
          where: { id: input.ticketId, tenantId: input.tenantId },
        });
        await appendToOutbox(
          tx,
          ticketUpdatedEvent(input.now, input.tenantId, {
            ticketId: input.ticketId,
            requesterId: ticket?.requesterId ?? '',
            changeKind: 'reply',
          }),
          { aggregateType: 'SupportTicket', aggregateId: input.ticketId, tenantId: input.tenantId },
        );
      }
      return {
        id: row.id,
        tenantId: row.tenantId,
        ticketId: row.ticketId,
        authorId: row.authorId,
        authorRole: row.authorRole as 'requester' | 'staff',
        body: row.body,
        createdAt: row.createdAt,
      };
    });
  }

  async listQueue(query: QueueQuery): Promise<{ items: QueueRow[]; total: number }> {
    const where = {
      tenantId: query.tenantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
    };
    const [rows, total] = await Promise.all([
      db().supportTicket.findMany({
        where,
        orderBy: { lastActivityAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      db().supportTicket.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        requesterId: r.requesterId,
        subject: r.subject,
        category: r.category as TicketCategory,
        status: r.status as TicketStatus,
        assigneeId: r.assigneeId,
        lastActivityAt: r.lastActivityAt,
      })),
      total,
    };
  }

  async assign(ctx: StaffMutationContext, assigneeId: string | null): Promise<TicketRecord> {
    return this.staffWrite(
      ctx,
      { assigneeId, lastActivityAt: ctx.now },
      {
        changeKind: 'assigned',
        assigneeId,
      },
    );
  }

  async changeStatus(ctx: StaffMutationContext, to: TicketStatus): Promise<TicketRecord> {
    return this.staffWrite(
      ctx,
      { status: to, lastActivityAt: ctx.now },
      {
        changeKind: 'status',
        toStatus: to,
      },
    );
  }

  /** Row mutation + `TicketUpdated` outbox event in ONE Prisma transaction (Art. XIV). */
  private async staffWrite(
    ctx: StaffMutationContext,
    data: Record<string, unknown>,
    payload: {
      changeKind: 'assigned' | 'status';
      toStatus?: TicketStatus;
      assigneeId?: string | null;
    },
  ): Promise<TicketRecord> {
    return db().$transaction(async (tx) => {
      await tx.supportTicket.updateMany({
        where: { id: ctx.ticketId, tenantId: ctx.tenantId },
        data,
      });
      const row = await tx.supportTicket.findFirst({
        where: { id: ctx.ticketId, tenantId: ctx.tenantId },
      });
      if (!row) throw new Error('ticket vanished mid-transaction');
      await appendToOutbox(
        tx,
        ticketUpdatedEvent(ctx.now, ctx.tenantId, {
          ticketId: ctx.ticketId,
          requesterId: row.requesterId,
          ...payload,
        }),
        { aggregateType: 'SupportTicket', aggregateId: ctx.ticketId, tenantId: ctx.tenantId },
      );
      return toRecord(row);
    });
  }
}
