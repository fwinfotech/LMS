import { Injectable } from '@nestjs/common';

import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  TranscriptionContentDto,
  TranscriptionLibraryPageDto,
} from './dto/transcription.dto.js';
import { TranscriptionService } from './transcription.service.js';

/**
 * Feature 033 — the admin AI-transcription read plane (US4). LIST is auto-scoped by the
 * request-scoped TenantPrismaService (a foreign org is empty by construction — tenant
 * isolation, Article VII); the transcript/summary CONTENT reads delegate to
 * TranscriptionService (default-deny + audited + org-scoped over the raw client). Reads of the
 * LIST are NOT audited (the 008/009 read convention — reads of the not-secret library); the
 * CONTENT reads ARE audited (transcription.transcript_accessed / access_denied — access always
 * has evidentiary value, FR-005). No new RBAC permission — the controller reuses consent:read.
 */
@Injectable()
export class TranscriptionAdminService {
  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly transcription: TranscriptionService,
  ) {}

  /** The org's AI-transcription library — facts only, NEVER the transcript text. */
  async listTranscriptions(filter: {
    meetingId?: string;
    limit?: number;
  }): Promise<TranscriptionLibraryPageDto> {
    const take = Math.min(Math.max(filter.limit ?? 50, 1), 200);
    const rows = await this.tenant.tenant.aiTranscriptionSession.findMany({
      where: {
        ...(filter.meetingId !== undefined ? { meetingId: filter.meetingId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        meetingId: r.meetingId,
        status: r.status,
        consentGateOutcome: r.consentGateOutcome,
        contentHash: r.contentHash,
        legalHold: r.legalHold,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /** Read a transcript's decrypted text — default-deny + audited, tenant-isolated. */
  async readTranscript(
    transcriptionSessionId: string,
    actor: { accountId: string; correlationId: string },
  ): Promise<TranscriptionContentDto> {
    return this.transcription.readTranscript(transcriptionSessionId, {
      organizationId: this.tenant.organizationId,
      accountId: actor.accountId,
      correlationId: actor.correlationId,
    });
  }

  /** Read a summary's decrypted text — default-deny + audited, tenant-isolated. */
  async readSummary(
    summaryId: string,
    actor: { accountId: string; correlationId: string },
  ): Promise<TranscriptionContentDto> {
    return this.transcription.readSummary(summaryId, {
      organizationId: this.tenant.organizationId,
      accountId: actor.accountId,
      correlationId: actor.correlationId,
    });
  }
}
