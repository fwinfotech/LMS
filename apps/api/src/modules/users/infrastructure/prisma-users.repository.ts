import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type { RoleName } from '../../auth/domain/role';
import { Invitation, type InvitationSnapshot, type InvitationStatus } from '../domain/invitation';
import type {
  InvitationRepository,
  MemberPage,
  MemberQueryRepository,
  MemberRow,
  UserProfileRepository,
} from '../domain/ports';
import type { ProfileSnapshot } from '../domain/profile';

const db = () => getClient('primary');

@Injectable()
export class PrismaUserProfileRepository implements UserProfileRepository {
  async findByAccountId(tenantId: string, accountId: string): Promise<ProfileSnapshot | null> {
    const r = await db().userProfile.findFirst({ where: { accountId, tenantId, deletedAt: null } });
    return r
      ? {
          accountId: r.accountId,
          tenantId: r.tenantId,
          displayName: r.displayName,
          avatarUrl: r.avatarUrl,
          phone: r.phone,
          dateOfBirth: r.dateOfBirth,
          locale: r.locale,
          timezone: r.timezone,
          notifications: { email: r.notifyEmail, push: r.notifyPush, inApp: r.notifyInApp },
        }
      : null;
  }

  async upsert(p: ProfileSnapshot): Promise<void> {
    const data = {
      tenantId: p.tenantId,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
      phone: p.phone,
      dateOfBirth: p.dateOfBirth,
      locale: p.locale,
      timezone: p.timezone,
      notifyEmail: p.notifications.email,
      notifyPush: p.notifications.push,
      notifyInApp: p.notifications.inApp,
    };
    await db().userProfile.upsert({
      where: { accountId: p.accountId },
      create: { accountId: p.accountId, ...data },
      update: data,
    });
  }
}

const rehydrateInvitation = (r: {
  id: string;
  tenantId: string;
  email: string;
  role: string;
  status: string;
  tokenHash: string;
  invitedBy: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
}): Invitation =>
  Invitation.rehydrate({
    id: r.id,
    tenantId: r.tenantId,
    email: r.email,
    role: r.role as RoleName,
    status: r.status as InvitationStatus,
    tokenHash: r.tokenHash,
    invitedBy: r.invitedBy,
    expiresAt: r.expiresAt,
    acceptedAt: r.acceptedAt,
    revokedAt: r.revokedAt,
  });

const writeRow = (s: InvitationSnapshot) => ({
  tenantId: s.tenantId,
  email: s.email,
  role: s.role,
  status: s.status,
  tokenHash: s.tokenHash,
  invitedBy: s.invitedBy,
  expiresAt: s.expiresAt,
  acceptedAt: s.acceptedAt,
  revokedAt: s.revokedAt,
});

@Injectable()
export class PrismaInvitationRepository implements InvitationRepository {
  async create(invitation: Invitation): Promise<void> {
    const s = invitation.snapshot();
    await db().$transaction(async (tx) => {
      await tx.invitation.create({ data: { id: s.id, ...writeRow(s) } });
      for (const ev of invitation.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Invitation',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async save(invitation: Invitation): Promise<void> {
    const s = invitation.snapshot();
    await db().$transaction(async (tx) => {
      await tx.invitation.update({ where: { id: s.id }, data: writeRow(s) });
      for (const ev of invitation.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Invitation',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async findById(tenantId: string, id: string): Promise<Invitation | null> {
    const r = await db().invitation.findFirst({ where: { id, tenantId } });
    return r ? rehydrateInvitation(r) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<Invitation | null> {
    const r = await db().invitation.findFirst({ where: { tokenHash } });
    return r ? rehydrateInvitation(r) : null;
  }

  async findPendingByEmail(tenantId: string, email: string): Promise<Invitation | null> {
    const r = await db().invitation.findFirst({
      where: { tenantId, email, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    return r ? rehydrateInvitation(r) : null;
  }
}

@Injectable()
export class PrismaMemberQueryRepository implements MemberQueryRepository {
  async list(
    tenantId: string,
    opts: { q?: string; status?: string; page: number; limit: number },
  ): Promise<MemberPage> {
    const where: Prisma.AccountWhereInput = { tenantId, deletedAt: null };
    if (opts.status !== undefined) where.status = opts.status;
    if (opts.q !== undefined && opts.q.length > 0) {
      where.OR = [
        { email: { contains: opts.q, mode: 'insensitive' } },
        { profile: { is: { displayName: { contains: opts.q, mode: 'insensitive' } } } },
      ];
    }
    const [rows, total] = await Promise.all([
      db().account.findMany({
        where,
        include: { profile: true },
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.limit,
        take: opts.limit,
      }),
      db().account.count({ where }),
    ]);
    return { items: rows.map(toMemberRow), total };
  }

  async findByAccountId(tenantId: string, accountId: string): Promise<MemberRow | null> {
    const r = await db().account.findFirst({
      where: { id: accountId, tenantId, deletedAt: null },
      include: { profile: true },
    });
    return r ? toMemberRow(r) : null;
  }
}

const toMemberRow = (r: {
  id: string;
  email: string;
  role: string;
  status: string;
  createdAt: Date;
  profile: { displayName: string } | null;
}): MemberRow => ({
  accountId: r.id,
  email: r.email,
  role: r.role,
  status: r.status,
  displayName: r.profile?.displayName ?? null,
  createdAt: r.createdAt,
});
