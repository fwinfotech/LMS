import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { PRISMA } from '../database/database.module.js';
import type { EraseResult, ErasureSubject, SubjectEraser } from '../erasure/subject-eraser.js';
import { SubjectErasureRegistry } from '../erasure/subject-erasure.registry.js';

/**
 * Feature 020 — the GUEST domain eraser. Mirrors `GuestsService.eraseGuestIdentity`
 * (pseudonymize `displayName`, set `erasedAt`, emit `guest.erased`) but uses the raw
 * @Global PRISMA client because GuestsService is request-scoped (can't be injected into
 * this singleton). Tenant-scoped by `organizationId`; idempotent on an already-erased
 * guest. The guest's append-only consent/audit rows are untouched (retained as
 * pseudonymous references — Article XIV).
 */
@Injectable()
export class GuestEraser implements SubjectEraser, OnModuleInit {
  readonly domain = 'GUEST' as const;

  constructor(
    private readonly registry: SubjectErasureRegistry,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async erase(subject: ErasureSubject): Promise<EraseResult> {
    if (subject.subjectGuestId === null) {
      return { action: 'NONE', affectedCount: 0 };
    }
    const guest = await this.prisma.guestIdentity.findFirst({
      where: {
        id: subject.subjectGuestId,
        organizationId: subject.organizationId,
      },
    });
    if (guest === null) {
      return { action: 'NONE', affectedCount: 0, detail: 'not-in-org' };
    }
    if (guest.erasedAt !== null) {
      return { action: 'PSEUDONYMIZED', affectedCount: 0, detail: 'already-erased' };
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.guestIdentity.update({
        where: { id: guest.id },
        data: { displayName: 'Erased guest', erasedAt: new Date() },
      });
      await this.audit.record(
        IdentityEvents.guestErased({
          actorAccountId: subject.actorAccountId,
          organizationId: subject.organizationId,
          guestId: guest.id,
          correlationId: subject.correlationId,
        }),
        tx,
      );
    });
    return { action: 'PSEUDONYMIZED', affectedCount: 1 };
  }
}
