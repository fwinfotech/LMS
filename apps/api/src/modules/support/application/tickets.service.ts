import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import {
  SupportStaffForbiddenError,
  TicketForbiddenError,
  TicketNotFoundError,
} from '../domain/errors';
import type {
  MyTicketRow,
  QueueFilters,
  QueueRow,
  StaffMutationContext,
  TicketNotification,
  TicketRecord,
  TicketReplyRecord,
  TicketRepository,
} from '../domain/ports';
import type { SupportNotifierPort } from '../domain/ports';
import { assertTransition, canTransition, type TicketStatus } from '../domain/ticket-status';
import type { TicketCategory } from '../domain/value-objects';
import { SUPPORT_NOTIFIER, TICKET_REPOSITORY } from '../support.tokens';
import { SupportPolicy } from './support.policy';

export interface OpenTicketDto {
  subject: string;
  description: string;
  category: TicketCategory;
}

/**
 * Support-ticket use cases (054). Tickets are owned by the requester within their org (Art. IV). A
 * member reads/replies to ONLY their own tickets; staff (`canStaff`) read/assign/transition the org
 * queue (INV REQUESTER-SCOPED-TICKET-ACCESS). All lifecycle moves go through the `TicketStatus`
 * transition table (INV TICKET-TRANSITION-GUARD). Staff reply/assign/status notify the requester +
 * write audit + append a `TicketUpdated` outbox event — never a direct notifications call (Art. XIV).
 */
@Injectable()
export class TicketsService {
  constructor(
    @Inject(TICKET_REPOSITORY) private readonly repo: TicketRepository,
    private readonly policy: SupportPolicy,
    @Inject(SUPPORT_NOTIFIER) private readonly notifier: SupportNotifierPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  /** Open a ticket owned by the authenticated requester (FR-005). Initial status `new`. */
  open(actor: Principal, dto: OpenTicketDto): Promise<TicketRecord> {
    return this.repo.open({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      requesterId: actor.accountId,
      subject: dto.subject,
      description: dto.description,
      category: dto.category,
      now: this.clock.now(),
    });
  }

  /** The requester's own tickets only — never another person's or org's (FR-006, INV). */
  listMine(
    actor: Principal,
    opts: { status?: TicketStatus; page?: number; limit?: number },
  ): Promise<{ items: MyTicketRow[]; page: number; limit: number; total: number }> {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    return this.repo
      .listMine(actor.tenantId, actor.accountId, {
        ...(opts.status ? { status: opts.status } : {}),
        page,
        limit,
      })
      .then(({ items, total }) => ({ items, page, limit, total }));
  }

  /** Read a ticket + its chronological thread. Requester-owns OR staff (FR-006). */
  async readThread(
    actor: Principal,
    ticketId: string,
  ): Promise<{ ticket: TicketRecord; replies: TicketReplyRecord[] }> {
    const ticket = await this.repo.findById(actor.tenantId, ticketId);
    if (!ticket) throw new TicketNotFoundError();
    if (!this.policy.canViewTicket(actor, ticket)) throw new TicketForbiddenError();
    const replies = await this.repo.listReplies(actor.tenantId, ticketId);
    return { ticket, replies };
  }

  /**
   * Add a reply (FR-006/009). The requester or staff may reply. A requester reply on a `resolved`
   * ticket re-opens it (allowed `resolved→open`). A staff reply notifies the requester + audits +
   * emits `TicketUpdated`. The repo wraps the row write + audit + outbox in one tx for staff actions.
   */
  async reply(actor: Principal, ticketId: string, body: string): Promise<TicketReplyRecord> {
    const ticket = await this.repo.findById(actor.tenantId, ticketId);
    if (!ticket) throw new TicketNotFoundError();
    if (!this.policy.canViewTicket(actor, ticket)) throw new TicketForbiddenError();

    const isStaff = this.policy.canStaff(actor, actor.tenantId);
    // A requester (non-staff) is always the requester role; staff replying is the staff role.
    const authorRole: 'requester' | 'staff' =
      !isStaff || ticket.requesterId === actor.accountId ? 'requester' : 'staff';

    // A requester reply on a resolved ticket re-opens it (the only auto-transition, D5).
    const newStatus =
      authorRole === 'requester' && ticket.status === 'resolved' ? ('open' as const) : undefined;
    if (newStatus) assertTransition(ticket.status, newStatus);

    const now = this.clock.now();
    const reply = await this.repo.addReply({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      ticketId,
      authorId: actor.accountId,
      authorRole,
      body,
      ...(newStatus ? { newStatus } : {}),
      staffAction: authorRole === 'staff',
      changeKind: 'reply',
      now,
    });

    if (authorRole === 'staff') {
      await this.audit.record({
        action: 'support.ticket.replied',
        actorId: actor.accountId,
        tenantId: actor.tenantId,
        resource: 'support_ticket',
        resourceId: ticketId,
        metadata: { replyId: reply.id },
        occurredAt: now,
      });
      await this.notify(ticket, 'reply');
    }
    return reply;
  }

  // ── staff queue ──────────────────────────────────────────────────────────

  /** The org queue, filterable + paged (FR-007). Strictly tenant-scoped; staff only. */
  async listQueue(
    actor: Principal,
    filters: QueueFilters & { page?: number; limit?: number },
  ): Promise<{ items: QueueRow[]; page: number; limit: number; total: number }> {
    this.assertStaff(actor);
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const { items, total } = await this.repo.listQueue({
      tenantId: actor.tenantId,
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
      page,
      limit,
    });
    return { items, page, limit, total };
  }

  /** Assign (or unassign with null) a ticket to an agent (FR-008). Notifies + audits + outbox. */
  async assign(
    actor: Principal,
    ticketId: string,
    assigneeId: string | null,
    correlationId?: string,
  ): Promise<TicketRecord> {
    this.assertStaff(actor);
    const ticket = await this.repo.findById(actor.tenantId, ticketId);
    if (!ticket) throw new TicketNotFoundError();
    const now = this.clock.now();
    const ctx: StaffMutationContext = {
      tenantId: actor.tenantId,
      ticketId,
      actorId: actor.accountId,
      changeKind: 'assigned',
      assigneeId,
      correlationId,
      now,
    };
    const updated = await this.repo.assign(ctx, assigneeId);
    await this.audit.record({
      action: 'support.ticket.assigned',
      actorId: actor.accountId,
      tenantId: actor.tenantId,
      resource: 'support_ticket',
      resourceId: ticketId,
      metadata: { assigneeId },
      occurredAt: now,
    });
    await this.notify(ticket, 'assigned');
    return updated;
  }

  /** Change status through the defined lifecycle (FR-008/009). Validates the transition (INV-1). */
  async changeStatus(
    actor: Principal,
    ticketId: string,
    to: TicketStatus,
    correlationId?: string,
  ): Promise<TicketRecord> {
    this.assertStaff(actor);
    const ticket = await this.repo.findById(actor.tenantId, ticketId);
    if (!ticket) throw new TicketNotFoundError();
    assertTransition(ticket.status, to); // raises InvalidTicketTransitionError (409)
    const now = this.clock.now();
    const ctx: StaffMutationContext = {
      tenantId: actor.tenantId,
      ticketId,
      actorId: actor.accountId,
      changeKind: 'status',
      toStatus: to,
      correlationId,
      now,
    };
    const updated = await this.repo.changeStatus(ctx, to);
    await this.audit.record({
      action: 'support.ticket.status_changed',
      actorId: actor.accountId,
      tenantId: actor.tenantId,
      resource: 'support_ticket',
      resourceId: ticketId,
      metadata: { from: ticket.status, to },
      occurredAt: now,
    });
    await this.notify(ticket, 'status', to);
    return updated;
  }

  private assertStaff(actor: Principal): void {
    if (!this.policy.canStaff(actor, actor.tenantId)) throw new SupportStaffForbiddenError();
  }

  /** Notify the affected requester (FR-010) — ids only, never the reply body or PII (Art. XIV). */
  private notify(
    ticket: TicketRecord,
    changeKind: TicketNotification['changeKind'],
    toStatus?: TicketStatus,
  ): Promise<void> {
    return this.notifier.notifyTicketUpdate({
      tenantId: ticket.tenantId,
      recipientId: ticket.requesterId,
      ticketId: ticket.id,
      changeKind,
      ...(toStatus ? { toStatus } : {}),
    });
  }
}

// re-export for tests
export { canTransition };
