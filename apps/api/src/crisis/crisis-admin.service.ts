import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import { toCrisisRegisterEntry } from './crisis.mappers.js';
import type { CrisisRegisterDto } from './dto/crisis.dto.js';

/**
 * Feature 031 — the admin crisis-register read (US4). Reads via the RAW client scoped by the path
 * :orgId (the guard chain already proved the actor's membership of that org — the 029 identity-
 * verification-admin precedent), so a foreign :orgId resolves to an EMPTY register (tenant
 * isolation, FR-006). PII-FREE: the entries project ids / subjectKey / kind / severity / timestamps
 * only — NEVER the responder note / location / phone.
 */
@Injectable()
export class CrisisAdminService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** The org-wide crisis register (newest-first). PII-free. */
  async listForOrg(organizationId: string): Promise<CrisisRegisterDto> {
    const rows = await this.prisma.crisisEvent.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
    });
    return { events: rows.map(toCrisisRegisterEntry) };
  }

  /** A single meeting's crisis events (newest-first), tenant-bounded by :orgId. PII-free. */
  async listForMeeting(
    organizationId: string,
    meetingId: string,
  ): Promise<CrisisRegisterDto> {
    const rows = await this.prisma.crisisEvent.findMany({
      where: { organizationId, meetingId },
      orderBy: { createdAt: 'desc' },
    });
    return { events: rows.map(toCrisisRegisterEntry) };
  }
}
