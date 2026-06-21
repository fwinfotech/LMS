import { Injectable } from '@nestjs/common';
import type { Recording } from '@repo/database';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  toAccessEvent,
  toCustodyEvent,
  toLibraryItem,
} from './recording.mappers.js';
import type {
  RecordingAccessLogDto,
  RecordingLibraryItemDto,
  RecordingLibraryPageDto,
  RecordingStatusDto,
} from './dto/recording.dto.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * T053 — the admin recording-library + access-log read service (US6). Reads via the
 * request-scoped TenantPrismaService (forcibly org-scoped, the 006 chat-export
 * pattern — a recording in another org is simply absent). Lists the org's recordings
 * (lifecycle facts + status) paginated by cursor, and composes a recording's access
 * log (issuance + use + denial) + custody trail in order. Returns NO media content;
 * a DELETED_BY_RETENTION recording shows as deleted with its custody intact. Reads
 * are NOT audited (the 009/audit-read convention — writes/issue/use are).
 */
@Injectable()
export class RecordingAdminService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  async listRecordings(input: {
    meetingId?: string;
    status?: RecordingStatusDto;
    cursor?: string;
    limit?: number;
  }): Promise<RecordingLibraryPageDto> {
    const limit = clampLimit(input.limit);
    const rows = await this.tenantPrisma.tenant.recording.findMany({
      where: {
        ...(input.meetingId !== undefined ? { meetingId: input.meetingId } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(input.cursor !== undefined
        ? { cursor: { id: input.cursor }, skip: 1 }
        : {}),
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const items: RecordingLibraryItemDto[] = [];
    for (const row of page) {
      items.push(await this.projectLibraryItem(row));
    }
    const nextCursor = hasMore ? (page[page.length - 1]?.id ?? null) : null;
    return { items, nextCursor };
  }

  async getAccessLog(input: { recordingId: string }): Promise<RecordingAccessLogDto | null> {
    const recording = await this.tenantPrisma.tenant.recording.findFirst({
      where: { id: input.recordingId },
    });
    if (recording === null) return null;

    const accessRows = await this.tenantPrisma.tenant.recordingAccessEvent.findMany({
      where: { recordingId: recording.id },
      orderBy: { createdAt: 'asc' },
    });
    const custodyRows = await this.tenantPrisma.tenant.recordingLifecycleEvent.findMany({
      where: { recordingId: recording.id },
      orderBy: { createdAt: 'asc' },
    });

    const access = [];
    for (const row of accessRows) {
      access.push(toAccessEvent(row, await this.actorName(row.actorAccountId, row.actorGuestId)));
    }
    const custody = [];
    for (const row of custodyRows) {
      const name =
        row.actorType === 'SYSTEM'
          ? 'system'
          : await this.actorName(row.actorAccountId, row.actorGuestId);
      custody.push(toCustodyEvent(row, name));
    }

    return {
      recording: await this.projectLibraryItem(recording),
      access,
      custody,
    };
  }

  // --- helpers ----------------------------------------------------------------

  private async projectLibraryItem(recording: Recording): Promise<RecordingLibraryItemDto> {
    const startedByDisplayName = await this.actorNameOrLabel(
      recording.startedByActorType,
      recording.startedByAccountId,
      recording.startedByGuestId,
      'Host',
    );
    const stoppedByDisplayName =
      recording.stoppedByActorType === null
        ? null
        : recording.stoppedByActorType === 'SYSTEM'
          ? 'system'
          : await this.actorNameOrLabel(
              recording.stoppedByActorType,
              recording.stoppedByAccountId,
              recording.stoppedByGuestId,
              'system',
            );
    return toLibraryItem(recording, { startedByDisplayName, stoppedByDisplayName });
  }

  /** Resolve an actor's claimed display name (account or guest); '' when unknown. */
  private async actorName(
    accountId: string | null,
    guestId: string | null,
  ): Promise<string> {
    if (accountId !== null) {
      const account = await this.tenantPrisma.raw.account.findUnique({
        where: { id: accountId },
        select: { displayName: true },
      });
      return account?.displayName ?? '';
    }
    if (guestId !== null) {
      const guest = await this.tenantPrisma.tenant.guestIdentity.findFirst({
        where: { id: guestId },
        select: { displayName: true },
      });
      return guest?.displayName ?? '';
    }
    return '';
  }

  private async actorNameOrLabel(
    actorType: string,
    accountId: string | null,
    guestId: string | null,
    fallback: string,
  ): Promise<string> {
    if (actorType === 'SYSTEM') return 'system';
    const name = await this.actorName(accountId, guestId);
    return name.length > 0 ? name : fallback;
  }
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || Number.isNaN(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
}
