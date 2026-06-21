import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuditEvent } from '@repo/database';
import { AppException } from '../common/app.exception.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AuditEnricher } from './audit-enricher.service.js';
import type { RedactionProfile } from './audit-redaction.js';
import { redactEventForViewer } from './audit-redaction.js';
import { resolveSessionKeys, sessionEventPredicate } from './audit-session.js';
import type { SessionTimelineResponseDto } from './dto/audit-events.dto.js';

/** A keyset cursor on the chronological `(createdAt asc, sequence asc)` order. */
interface TimelineCursor {
  createdAt: string;
  sequence: number;
}

/**
 * Feature 009 US5 — chronological session reconstruction (FR-020). Gathers ONLY
 * a session's events (correlated by session/room reference, the shared
 * `sessionEventPredicate`), merges them across emitting features into one
 * sequence ordered `(createdAt asc, sequence asc)` — the per-org chain
 * `sequence` is the deterministic tiebreak on equal timestamps — pages forward
 * chronologically, redacts each item, and reads through `TenantPrismaService`
 * (another org's session → NOT_FOUND). Adds NO table (a read composition).
 */
@Injectable()
export class AuditTimelineService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly enricher: AuditEnricher,
  ) {}

  async forSession(
    sessionRef: string,
    options: { limit: number; cursor?: string | undefined },
    profile: RedactionProfile,
  ): Promise<SessionTimelineResponseDto> {
    const keys = await resolveSessionKeys(this.tenantPrisma.tenant, sessionRef);
    if (!keys.exists) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Resource not found',
      );
    }

    const predicate = sessionEventPredicate(sessionRef, keys);
    const cursor = this.decodeCursor(options.cursor);

    const rows: AuditEvent[] = await this.tenantPrisma.tenant.auditEvent.findMany({
      where: {
        ...predicate,
        ...(cursor !== null
          ? {
              OR: [
                { createdAt: { gt: new Date(cursor.createdAt) } },
                {
                  createdAt: new Date(cursor.createdAt),
                  sequence: { gt: cursor.sequence },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { sequence: 'asc' }],
      take: options.limit + 1,
    });

    const hasMore = rows.length > options.limit;
    const page = hasMore ? rows.slice(0, options.limit) : rows;
    const items = (await this.enricher.enrich(page)).map((item) =>
      redactEventForViewer(item, profile),
    );
    const last = page[page.length - 1];

    return {
      session: {
        sessionRef,
        ...(keys.meetingRef !== null ? { meetingRef: keys.meetingRef } : {}),
      },
      items,
      nextCursor:
        hasMore && last !== undefined
          ? this.encodeCursor({
              createdAt: last.createdAt.toISOString(),
              sequence: last.sequence,
            })
          : null,
    };
  }

  private encodeCursor(cursor: TimelineCursor): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
  }

  private decodeCursor(raw: string | undefined): TimelineCursor | null {
    if (raw === undefined) return null;
    try {
      const parsed: unknown = JSON.parse(
        Buffer.from(raw, 'base64url').toString('utf8'),
      );
      if (
        parsed !== null &&
        typeof parsed === 'object' &&
        typeof (parsed as TimelineCursor).createdAt === 'string' &&
        typeof (parsed as TimelineCursor).sequence === 'number'
      ) {
        return parsed as TimelineCursor;
      }
    } catch {
      /* malformed cursor → start from the beginning */
    }
    return null;
  }
}
