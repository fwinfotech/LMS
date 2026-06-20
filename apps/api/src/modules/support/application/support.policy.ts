import { Injectable } from '@nestjs/common';

import type { Principal } from '../../auth/application/policy.service';
import { atLeast } from '../../auth/domain/role';

/**
 * Resource-scoped support authorization (054, Art. V). Decisions are pure and live in the application
 * layer; controllers only consult this. Two predicates:
 *
 *  - `canStaff` — the org support queue / authoring / feedback list, gated to `atLeast('org_admin')`
 *    in the actor's own org (a dedicated `support_agent` capability is a documented follow-up, D6).
 *  - `canViewTicket` — a non-staff actor may read/reply to a ticket ONLY when they opened it
 *    (`requesterId === actor.accountId`); staff may access any ticket in their org (INV
 *    REQUESTER-SCOPED-TICKET-ACCESS). Cross-tenant is always refused (Art. IV).
 */
@Injectable()
export class SupportPolicy {
  /** Org staff (queue, authoring, feedback list). super_admin anywhere; org_admin+ in own org. */
  canStaff(actor: Principal, tenantId: string): boolean {
    if (actor.role === 'super_admin') return true;
    if (actor.tenantId !== tenantId) return false;
    return atLeast(actor.role, 'org_admin');
  }

  /** Requester-owns-ticket OR staff. Foreign tenant always refused. */
  canViewTicket(actor: Principal, ticket: { tenantId: string; requesterId: string }): boolean {
    if (actor.tenantId !== ticket.tenantId) return false;
    if (ticket.requesterId === actor.accountId) return true;
    return this.canStaff(actor, ticket.tenantId);
  }
}
