import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import type {
  EraseResult,
  ErasureSubject,
  SubjectEraser,
} from '../erasure/subject-eraser.js';
import { SubjectErasureRegistry } from '../erasure/subject-erasure.registry.js';
import { AccountsService } from './accounts.service.js';

/**
 * Feature 020 — the ACCOUNT domain eraser. Reuses the canonical pseudonymization
 * (`AccountsService.anonymizeAccount`, the SAME path as self-service `/me/erase`) so
 * there is one implementation. Tenant-guarded: only erases an account that is a member
 * of the requesting org (Article VII). Idempotent — an already-erased account is a no-op.
 * Throwing (e.g. LAST_OWNER for a sole active owner) is caught by the orchestrator and
 * recorded as a PARTIAL failure for the org to resolve (never silent).
 */
@Injectable()
export class AccountEraser implements SubjectEraser, OnModuleInit {
  readonly domain = 'ACCOUNT' as const;

  constructor(
    private readonly registry: SubjectErasureRegistry,
    private readonly accounts: AccountsService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async erase(subject: ErasureSubject): Promise<EraseResult> {
    if (subject.subjectAccountId === null) {
      return { action: 'NONE', affectedCount: 0 };
    }
    const account = await this.prisma.account.findUnique({
      where: { id: subject.subjectAccountId },
    });
    if (account === null) {
      return { action: 'NONE', affectedCount: 0, detail: 'not-found' };
    }
    // Tenant scope (Article VII): the requesting org may only erase its own member.
    const membership = await this.prisma.membership.findFirst({
      where: {
        accountId: subject.subjectAccountId,
        organizationId: subject.organizationId,
      },
      select: { id: true },
    });
    if (membership === null) {
      return { action: 'NONE', affectedCount: 0, detail: 'not-in-org' };
    }
    if (account.erasedAt !== null) {
      return { action: 'PSEUDONYMIZED', affectedCount: 0, detail: 'already-erased' };
    }
    await this.accounts.anonymizeAccount(
      subject.subjectAccountId,
      subject.correlationId,
    );
    return { action: 'PSEUDONYMIZED', affectedCount: 1 };
  }
}
