import { Inject, Injectable } from '@nestjs/common';
import { correlationId } from '@repo/conferencing-domain';

import type { PlaceLegalHoldDto } from '../admin/dto/legal-holds.dto.js';
import { LegalHoldsService } from '../admin/legal-holds.service.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { BulkLegalHoldResultDto, BulkPlaceLegalHoldDto } from './dto/matter.dto.js';
import { MatterEvents } from './matter-events.js';
import { MattersService } from './matters.service.js';

/**
 * Feature 036 (T013) — the matter-scoped bulk legal-hold service (US4; FR-007). Places a legal
 * hold across EVERY linked SESSION/FILE scope of a matter by REUSING the 014 LegalHoldsService.place
 * (no new mechanism, no new model) — each per-scope place flips the in-scope `legalHold` columns
 * the data-class sweeps read and emits the existing admin.legal_hold.placed (so every per-scope
 * hold is audited). On top, this service emits ONE matter.legal_hold_bulk_placed summarizing the
 * bulk action (US4/SC-005).
 *
 * Scope derivation from a matter's links: a FILE link → a FILE hold on the fileId; a
 * MEDIA_SESSION/SEALED_SESSION/MEETING/RECORDING link → the underlying mediaSessionId(s), each
 * held under BOTH the RECORDING and CHAT data classes (a SESSION hold covers a session's
 * recordings + chat, the 014 setHoldColumns contract). Every scope id is resolved THROUGH the
 * tenant client (a foreign target is invisible by construction). place is idempotent (re-place
 * returns the existing ACTIVE hold), so a re-run of the bulk action is a no-op.
 */
@Injectable()
export class MatterLegalHoldService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(LegalHoldsService) private readonly legalHolds: LegalHoldsService,
    private readonly audit: AuditRecorder,
    private readonly matters: MattersService,
  ) {}

  /** Bulk-place a hold across the matter's linked scopes (idempotent, fully audited). */
  async bulkPlace(
    matterId: string,
    dto: BulkPlaceLegalHoldDto,
    actorAccountId: string,
  ): Promise<BulkLegalHoldResultDto> {
    const orgId = this.tenantPrisma.organizationId;
    await this.matters.requireMatter(matterId);

    const scopes = await this.deriveScopes(matterId, dto.reason);
    let placedCount = 0;
    for (const scope of scopes) {
      // Reuse the 014 seam: each place flips columns + emits admin.legal_hold.placed (audited).
      await this.legalHolds.place(scope, actorAccountId);
      placedCount += 1;
    }

    // ONE summary audit on top of the per-scope admin.legal_hold.placed events (US4/SC-005).
    const cid = correlationId();
    await this.audit.record(
      MatterEvents.legalHoldBulkPlaced({
        organizationId: orgId,
        actorAccountId,
        correlationId: cid,
        matterId,
        placedCount,
        scopeCount: scopes.length,
      }),
    );

    return { scopeCount: scopes.length, placedCount };
  }

  /**
   * Derive the de-duplicated set of PlaceLegalHoldDto scopes from the matter's links. SESSION
   * scopes (mediaSessionIds) are held under BOTH RECORDING + CHAT; FILE scopes under FILE. Every
   * id is resolved through the tenant client (foreign rows are invisible).
   */
  private async deriveScopes(
    matterId: string,
    reason: string | undefined,
  ): Promise<PlaceLegalHoldDto[]> {
    const links = await this.tenantPrisma.tenant.matterLink.findMany({
      where: { matterId },
      select: { linkType: true, targetId: true },
    });

    const sessionIds = new Set<string>();
    const fileIds = new Set<string>();

    for (const link of links) {
      switch (link.linkType) {
        case 'MEDIA_SESSION':
          sessionIds.add(link.targetId);
          break;
        case 'FILE':
          fileIds.add(link.targetId);
          break;
        case 'RECORDING': {
          const recording = await this.tenantPrisma.tenant.vmRecording.findUnique({
            where: { id: link.targetId },
            select: { mediaSessionId: true },
          });
          if (recording !== null) sessionIds.add(recording.mediaSessionId);
          break;
        }
        case 'SEALED_SESSION': {
          const sealed = await this.tenantPrisma.tenant.sealedSession.findUnique({
            where: { id: link.targetId },
            select: { mediaSessionId: true },
          });
          if (sealed !== null) sessionIds.add(sealed.mediaSessionId);
          break;
        }
        case 'MEETING': {
          const mediaSessions = await this.tenantPrisma.tenant.mediaSession.findMany({
            where: { meetingId: link.targetId },
            select: { id: true },
          });
          for (const s of mediaSessions) sessionIds.add(s.id);
          break;
        }
      }
    }

    const scopes: PlaceLegalHoldDto[] = [];
    for (const sessionId of sessionIds) {
      for (const dataClass of ['RECORDING', 'CHAT'] as const) {
        scopes.push({
          dataClass,
          scopeType: 'SESSION',
          scopeId: sessionId,
          ...(reason !== undefined ? { reason } : {}),
        });
      }
    }
    for (const fileId of fileIds) {
      scopes.push({
        dataClass: 'FILE',
        scopeType: 'FILE',
        scopeId: fileId,
        ...(reason !== undefined ? { reason } : {}),
      });
    }
    return scopes;
  }
}
