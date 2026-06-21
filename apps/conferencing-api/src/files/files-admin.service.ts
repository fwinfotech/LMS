import { Injectable } from '@nestjs/common';
import type { File } from '@repo/conferencing-db';

import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  FileAccessLogDto,
  FileLibraryItemDto,
  FileLibraryPageDto,
  FileLifecycleStateDto,
} from './dto/files.dto.js';
import { toAccessEventDto, toFileVersionDto, toLibraryItem } from './files.mappers.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * T060 — the admin file-library + access-log read service (Phase 11). Reads via the
 * request-scoped TenantPrismaService (forcibly org-scoped, the 008 recording-admin
 * pattern — a file in another org is simply absent). Lists the org's files (lifecycle
 * facts + status) paginated by cursor, and composes a file's access log (the version
 * history + every file.* event in order). Returns NO file content; an
 * EXPIRED_DELETED/QUARANTINED file shows its state with its access log intact. Reads
 * are NOT audited (the 009/audit-read convention).
 */
@Injectable()
export class FilesAdminService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  async listFiles(input: {
    meetingId?: string;
    status?: FileLifecycleStateDto;
    cursor?: string;
    limit?: number;
  }): Promise<FileLibraryPageDto> {
    const limit = clampLimit(input.limit);
    const rows = await this.tenantPrisma.tenant.file.findMany({
      where: {
        ...(input.meetingId !== undefined ? { meetingId: input.meetingId } : {}),
        ...(input.status !== undefined ? { lifecycleState: input.status } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(input.cursor !== undefined ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const items: FileLibraryItemDto[] = [];
    for (const row of page) {
      items.push(await this.projectLibraryItem(row));
    }
    const nextCursor = hasMore ? (page[page.length - 1]?.id ?? null) : null;
    return { items, nextCursor };
  }

  async getAccessLog(input: { fileId: string }): Promise<FileAccessLogDto | null> {
    const file = await this.tenantPrisma.tenant.file.findFirst({
      where: { id: input.fileId },
    });
    if (file === null) return null;

    const versions = await this.tenantPrisma.tenant.fileVersion.findMany({
      where: { fileId: file.id },
      orderBy: { versionSequence: 'asc' },
    });
    const events = await this.tenantPrisma.tenant.fileAccessEvent.findMany({
      where: { fileId: file.id },
      orderBy: { createdAt: 'asc' },
    });

    return {
      file: await this.projectLibraryItem(file),
      versions: versions.map((v) => toFileVersionDto(v)),
      events: events.map((e) => toAccessEventDto(e)),
    };
  }

  // --- helpers ----------------------------------------------------------------

  private async projectLibraryItem(file: File): Promise<FileLibraryItemDto> {
    const versions = await this.tenantPrisma.tenant.fileVersion.findMany({
      where: { fileId: file.id },
      orderBy: { versionSequence: 'desc' },
      select: { id: true, versionSequence: true },
    });
    const currentVersionSequence =
      file.currentVersionId !== null
        ? (versions.find((v) => v.id === file.currentVersionId)?.versionSequence ?? null)
        : (versions[0]?.versionSequence ?? null);
    return toLibraryItem(file, {
      currentVersionSequence,
      versionCount: versions.length,
    });
  }
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || Number.isNaN(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
}
