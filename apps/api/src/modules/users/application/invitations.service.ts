import { createHash, randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ForbiddenError, ValidationFailedError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AuthService } from '../../auth/application/auth.service';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { EmailAddress } from '../../auth/domain/email';
import { EmailTakenError } from '../../auth/domain/errors';
import { isRole } from '../../auth/domain/role';
import { InvitationNotFoundError, MemberEmailTakenError } from '../domain/errors';
import { Invitation, type InvitationSnapshot } from '../domain/invitation';
import type { InvitationRepository, NotifierPort, UserProfileRepository } from '../domain/ports';
import { INVITATION_REPOSITORY, NOTIFIER, USER_PROFILE_REPOSITORY } from '../users.tokens';
import type { AcceptResult, InvitationView } from './dto';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

const toView = (s: InvitationSnapshot, acceptToken: string | null): InvitationView => ({
  id: s.id,
  email: s.email,
  role: s.role,
  status: s.status,
  expiresAt: s.expiresAt.toISOString(),
  ...(acceptToken !== null ? { acceptToken } : {}),
});

/** Invitation lifecycle (FR-006..010). Admin invites; invitee accepts with a token to get an account. */
@Injectable()
export class InvitationsService {
  constructor(
    @Inject(INVITATION_REPOSITORY) private readonly invitations: InvitationRepository,
    @Inject(USER_PROFILE_REPOSITORY) private readonly profiles: UserProfileRepository,
    @Inject(NOTIFIER) private readonly notifier: NotifierPort,
    private readonly policy: PolicyService,
    private readonly auth: AuthService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async invite(actor: Principal, email: string, role: string): Promise<InvitationView> {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Not allowed to invite members');
    }
    if (!isRole(role)) throw new ValidationFailedError('Unknown role');
    // An admin may never invite (and thus mint) a role above their own rank (mirrors role changes).
    if (!this.policy.canManageRole(actor, actor.tenantId, role)) {
      throw new ForbiddenError('Cannot invite a role above your own');
    }
    const emailNorm = EmailAddress.create(email).value;
    const now = this.clock.now();

    // FR-009: a repeated invite to a still-live pending address returns the same invitation; a
    // time-expired one is reconciled to 'expired' first so a fresh invitation can be issued.
    const existing = await this.invitations.findPendingByEmail(actor.tenantId, emailNorm);
    if (existing) {
      if (!existing.isExpired(now)) return toView(existing.snapshot(), null);
      existing.expire();
      await this.invitations.save(existing);
    }

    const raw = randomBytes(32).toString('base64url');
    const invitation = Invitation.issue({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      email: emailNorm,
      role,
      tokenHash: sha256(raw),
      invitedBy: actor.accountId,
      expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
      occurredAt: now,
    });
    try {
      await this.invitations.create(invitation);
    } catch {
      // Lost the (tenant,email) pending-unique race — return whichever invitation won.
      const winner = await this.invitations.findPendingByEmail(actor.tenantId, emailNorm);
      if (winner && !winner.isExpired(now)) return toView(winner.snapshot(), null);
      throw new MemberEmailTakenError();
    }
    await this.notifier.sendInvitation({
      tenantId: actor.tenantId,
      email: emailNorm,
      role,
      acceptToken: raw,
    });
    await this.audit.record({
      action: 'invitation.issued',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'invitation',
      resourceId: invitation.snapshot().id,
      metadata: { role },
      occurredAt: now,
    });
    return toView(invitation.snapshot(), raw);
  }

  async accept(token: string, password: string, displayName?: string): Promise<AcceptResult> {
    const now = this.clock.now();
    const invitation = await this.invitations.findByTokenHash(sha256(token));
    if (!invitation) throw new InvitationNotFoundError();
    invitation.accept(now); // throws if not pending or expired
    const snap = invitation.snapshot();
    let accountId: string;
    try {
      accountId = await this.auth.createInvitedAccount(
        snap.tenantId,
        snap.email,
        password,
        snap.role,
      );
    } catch (e) {
      // The address already has an account (e.g. a prior partial accept that set the password, or an
      // existing member): surface a clear 409 rather than orphaning. The existing account is usable.
      if (e instanceof EmailTakenError) throw new MemberEmailTakenError();
      throw e;
    }
    await this.profiles.upsert({
      accountId,
      tenantId: snap.tenantId,
      displayName: displayName?.trim() || snap.email,
      avatarUrl: null,
      phone: null,
      dateOfBirth: null,
      locale: 'en',
      timezone: 'Asia/Kolkata',
      notifications: { email: true, push: true, inApp: true },
    });
    await this.invitations.save(invitation);
    await this.audit.record({
      action: 'invitation.accepted',
      tenantId: snap.tenantId,
      actorId: accountId,
      resource: 'invitation',
      resourceId: snap.id,
      occurredAt: now,
    });
    return { accountId };
  }

  async revoke(actor: Principal, id: string): Promise<void> {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Not allowed to revoke invitations');
    }
    const invitation = await this.invitations.findById(actor.tenantId, id);
    if (!invitation) throw new InvitationNotFoundError();
    const now = this.clock.now();
    invitation.revoke(now);
    await this.invitations.save(invitation);
    await this.audit.record({
      action: 'invitation.revoked',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'invitation',
      resourceId: id,
      occurredAt: now,
    });
  }
}
