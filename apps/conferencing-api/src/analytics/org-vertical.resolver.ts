import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, TemplateVertical } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import { DEFAULT_VERTICAL } from './vertical-report-set.registry.js';

/**
 * T016 — org-vertical resolver (feature 018, research R8).
 *
 * Resolves an org's active vertical from its meeting templates (`MeetingTemplate.vertical`): the
 * predominant ACTIVE template's vertical, defaulting to {@link DEFAULT_VERTICAL} (THERAPY, the
 * MVP standing decision) when the org has no ACTIVE template. Reuses the EXISTING TemplateVertical
 * enum (011) — analytics does not redefine it. Reads via the global PRISMA client (a cross-table
 * read used by both the request path and the refresh job; the org id is supplied explicitly).
 */
@Injectable()
export class OrgVerticalResolver {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** The org's active vertical (predominant ACTIVE template), default THERAPY when none. */
  async resolve(organizationId: string): Promise<TemplateVertical> {
    const grouped = await this.prisma.meetingTemplate.groupBy({
      by: ['vertical'],
      where: { organizationId, status: 'ACTIVE' },
      _count: { _all: true },
      orderBy: { _count: { vertical: 'desc' } },
      take: 1,
    });
    const top = grouped[0];
    return top?.vertical ?? DEFAULT_VERTICAL;
  }
}
