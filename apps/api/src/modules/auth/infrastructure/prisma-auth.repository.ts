import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import { Account, type AccountStatus } from '../domain/account';
import type {
  AccountRepository,
  ChallengeRepository,
  SessionRepository,
  SessionRow,
} from '../domain/ports';
import type { RoleName } from '../domain/role';

const db = () => getClient('primary');

interface AccountRow {
  id: string;
  tenantId: string;
  email: string;
  passwordHash: string;
  status: string;
  emailVerified: boolean;
  role: string;
  passwordChangedAt: Date;
  failedLogins: number;
  lockedUntil: Date | null;
}

const rehydrate = (r: AccountRow): Account =>
  Account.rehydrate({
    id: r.id,
    tenantId: r.tenantId,
    email: r.email,
    passwordHash: r.passwordHash,
    status: r.status as AccountStatus,
    emailVerified: r.emailVerified,
    role: r.role as RoleName,
    passwordChangedAt: r.passwordChangedAt,
    failedLogins: r.failedLogins,
    lockedUntil: r.lockedUntil,
  });

const toRow = (a: Account) => {
  const s = a.snapshot();
  return {
    email: s.email,
    passwordHash: s.passwordHash,
    status: s.status,
    emailVerified: s.emailVerified,
    role: s.role,
    passwordChangedAt: s.passwordChangedAt,
    failedLogins: s.failedLogins,
    lockedUntil: s.lockedUntil,
  };
};

@Injectable()
export class PrismaAccountRepository implements AccountRepository {
  async create(account: Account): Promise<void> {
    const s = account.snapshot();
    await db().$transaction(async (tx) => {
      await tx.account.create({ data: { id: s.id, tenantId: s.tenantId, ...toRow(account) } });
      for (const ev of account.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Account',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async save(account: Account): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.account.update({ where: { id: account.snapshot().id }, data: toRow(account) });
      for (const ev of account.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Account',
          aggregateId: account.snapshot().id,
          tenantId: account.tenantId,
        });
      }
    });
  }

  async findById(tenantId: string, id: string): Promise<Account | null> {
    const r = await db().account.findFirst({ where: { id, tenantId, deletedAt: null } });
    return r ? rehydrate(r) : null;
  }

  async findByEmail(tenantId: string, email: string): Promise<Account | null> {
    const r = await db().account.findFirst({ where: { tenantId, email, deletedAt: null } });
    return r ? rehydrate(r) : null;
  }
}

const toSessionRow = (r: {
  id: string;
  tenantId: string;
  accountId: string;
  familyId: string;
  currentJti: string;
  device: string | null;
  ip: string | null;
  lastActiveAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}): SessionRow => r;

@Injectable()
export class PrismaSessionRepository implements SessionRepository {
  async create(row: Omit<SessionRow, 'lastActiveAt' | 'revokedAt'>): Promise<void> {
    await db().session.create({
      data: {
        id: row.id,
        tenantId: row.tenantId,
        accountId: row.accountId,
        familyId: row.familyId,
        currentJti: row.currentJti,
        device: row.device,
        ip: row.ip,
        expiresAt: row.expiresAt,
      },
    });
  }

  async findById(id: string): Promise<SessionRow | null> {
    const r = await db().session.findUnique({ where: { id } });
    return r ? toSessionRow(r) : null;
  }

  async rotate(id: string, newJti: string, now: Date): Promise<void> {
    await db().session.update({ where: { id }, data: { currentJti: newJti, lastActiveAt: now } });
  }

  async revoke(tenantId: string, accountId: string, id: string, now: Date): Promise<boolean> {
    const res = await db().session.updateMany({
      where: { id, tenantId, accountId, revokedAt: null },
      data: { revokedAt: now },
    });
    return res.count > 0;
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    await db().session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  async revokeAllForAccount(accountId: string, now: Date): Promise<void> {
    await db().session.updateMany({
      where: { accountId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  async listActive(tenantId: string, accountId: string): Promise<SessionRow[]> {
    const rows = await db().session.findMany({
      where: { tenantId, accountId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastActiveAt: 'desc' },
    });
    return rows.map(toSessionRow);
  }
}

@Injectable()
export class PrismaChallengeRepository implements ChallengeRepository {
  async create(c: {
    id: string;
    tenantId: string;
    accountId: string;
    type: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await db().verificationChallenge.create({ data: c });
  }

  async findValid(
    tokenHash: string,
    type: string,
    now: Date,
  ): Promise<{ id: string; accountId: string; tenantId: string } | null> {
    const r = await db().verificationChallenge.findFirst({
      where: { tokenHash, type, usedAt: null, expiresAt: { gt: now } },
    });
    return r ? { id: r.id, accountId: r.accountId, tenantId: r.tenantId } : null;
  }

  async markUsed(id: string, now: Date): Promise<void> {
    await db().verificationChallenge.update({ where: { id }, data: { usedAt: now } });
  }
}
