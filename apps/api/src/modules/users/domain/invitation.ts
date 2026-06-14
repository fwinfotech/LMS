import { AggregateRoot, type DomainEvent } from '@repo/shared-kernel';

import type { RoleName } from '../../auth/domain/role';
import { InvitationExpiredError, InvitationNotPendingError } from './errors';

export type InvitationStatus = 'pending' | 'accepted' | 'expired' | 'revoked';

export interface InvitationSnapshot {
  id: string;
  tenantId: string;
  email: string;
  role: RoleName;
  status: InvitationStatus;
  tokenHash: string;
  invitedBy: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
}

/** Invitation aggregate (010). State machine: pending → accepted | revoked (| expired by time). */
export class Invitation extends AggregateRoot<string> {
  private constructor(private s: InvitationSnapshot) {
    super(s.id);
  }

  static issue(input: {
    id: string;
    tenantId: string;
    email: string;
    role: RoleName;
    tokenHash: string;
    invitedBy: string;
    expiresAt: Date;
    occurredAt: Date;
  }): Invitation {
    const inv = new Invitation({
      id: input.id,
      tenantId: input.tenantId,
      email: input.email,
      role: input.role,
      status: 'pending',
      tokenHash: input.tokenHash,
      invitedBy: input.invitedBy,
      expiresAt: input.expiresAt,
      acceptedAt: null,
      revokedAt: null,
    });
    inv.addEvent(
      inv.event('MemberInvited', input.occurredAt, { email: input.email, role: input.role }),
    );
    return inv;
  }

  static rehydrate(s: InvitationSnapshot): Invitation {
    return new Invitation(s);
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get email(): string {
    return this.s.email;
  }
  get role(): RoleName {
    return this.s.role;
  }
  get status(): InvitationStatus {
    return this.s.status;
  }

  accept(now: Date): void {
    if (this.s.status !== 'pending') throw new InvitationNotPendingError();
    if (this.s.expiresAt <= now) throw new InvitationExpiredError();
    this.s.status = 'accepted';
    this.s.acceptedAt = now;
    this.addEvent(
      this.event('InvitationAccepted', now, { email: this.s.email, role: this.s.role }),
    );
  }

  revoke(now: Date): void {
    if (this.s.status !== 'pending') throw new InvitationNotPendingError();
    this.s.status = 'revoked';
    this.s.revokedAt = now;
    this.addEvent(this.event('InvitationRevoked', now, { email: this.s.email }));
  }

  /** Reconcile a time-expired pending invitation to the terminal 'expired' state (FR-008). */
  expire(): void {
    if (this.s.status === 'pending') this.s.status = 'expired';
  }

  isExpired(now: Date): boolean {
    return this.s.status === 'pending' && this.s.expiresAt <= now;
  }

  snapshot(): InvitationSnapshot {
    return { ...this.s };
  }

  private event(name: string, occurredAt: Date, extra: Record<string, unknown> = {}): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { invitationId: this.id, ...extra },
    };
  }
}
