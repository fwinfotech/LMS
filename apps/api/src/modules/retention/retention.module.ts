import {
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';
import { type AuditRecordPort, type Clock, ForbiddenError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../common/tokens';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { APPEND_ONLY_TABLES, PURGEABLE_TABLES, purgeCutoff } from './domain/retention-policy';

const db = () => getClient('primary');
const PURGE_BATCH = 500;

export interface PurgeResult {
  readonly table: string;
  readonly dataClass: string;
  readonly purged: number;
}

/**
 * Data lifecycle & retention (026, Art. VI/IX). Scheduled purge of soft-deleted rows past their
 * retention window (batched with FOR UPDATE SKIP LOCKED so the worker scales and never long-locks),
 * plus tenant offboarding (full export manifest + soft-delete of the org root). Append-only stores are
 * structurally excluded, so erasure/retention coexist with the tamper-evident audit trail.
 */
@Injectable()
export class RetentionService {
  constructor(
    private readonly policy: PolicyService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  /** Hard-delete every soft-deleted row older than its class window. Worker-invoked or admin-triggered. */
  async runPurge(actor: Principal): Promise<{ results: PurgeResult[]; total: number }> {
    if (actor.role !== 'super_admin') {
      throw new ForbiddenError('Retention purge is a platform-administrator action');
    }
    const now = this.clock.now();
    const results: PurgeResult[] = [];
    for (const t of PURGEABLE_TABLES) {
      // Guard: never emit a purge against an append-only store, whatever the policy table says.
      if (APPEND_ONLY_TABLES.includes(t.table)) continue;
      const cutoff = purgeCutoff(now, t.windowDays);
      const purged = await this.purgeTable(t.table, cutoff);
      results.push({ table: t.table, dataClass: t.dataClass, purged });
    }
    const total = results.reduce((n, r) => n + r.purged, 0);
    await this.audit.record({
      action: 'retention.purged',
      actorId: actor.accountId,
      resource: 'retention',
      metadata: { total, byClass: results },
      occurredAt: now,
    });
    return { results, total };
  }

  /** Batched, lock-skipping purge of one allow-listed table. Returns rows removed. */
  private async purgeTable(table: string, cutoff: Date): Promise<number> {
    let removed = 0;
    for (;;) {
      // table is from the fixed PURGEABLE_TABLES allow-list — not user input — so interpolation is safe.
      const affected = await db().$executeRawUnsafe(
        `DELETE FROM "${table}" WHERE id IN (
           SELECT id FROM "${table}"
           WHERE deleted_at IS NOT NULL AND deleted_at < $1
           ORDER BY deleted_at
           LIMIT ${PURGE_BATCH}
           FOR UPDATE SKIP LOCKED
         )`,
        cutoff,
      );
      removed += affected;
      if (affected < PURGE_BATCH) break;
    }
    return removed;
  }

  /**
   * Offboard a tenant: produce a full export manifest (row counts per owned table) and soft-delete the
   * org root so its data enters the retention window. Append-only audit/consent rows are deliberately
   * retained for the legal window; subject-level erasure remains owned by 009.
   */
  async offboardTenant(
    actor: Principal,
    tenantId: string,
  ): Promise<{ tenantId: string; manifest: Record<string, number> }> {
    if (actor.role !== 'super_admin') {
      throw new ForbiddenError('Tenant offboarding is a platform-administrator action');
    }
    const now = this.clock.now();
    const manifest: Record<string, number> = {};
    const owned = [...PURGEABLE_TABLES.map((t) => t.table), ...APPEND_ONLY_TABLES];
    for (const table of owned) {
      // The org root keys on its own id; every other owned table carries tenant_id.
      const column = table === 'tenants' ? 'id' : 'tenant_id';
      const rows = await db().$queryRawUnsafe<Array<{ count: bigint }>>(
        `SELECT COUNT(*)::bigint AS count FROM "${table}" WHERE "${column}" = $1`,
        tenantId,
      );
      manifest[table] = Number(rows[0]?.count ?? 0);
    }
    await db().tenant.updateMany({
      where: { id: tenantId, deletedAt: null },
      data: { deletedAt: now },
    });
    await this.audit.record({
      action: 'tenant.offboarded',
      actorId: actor.accountId,
      tenantId,
      resource: 'tenant',
      resourceId: tenantId,
      metadata: { manifest },
      occurredAt: now,
    });
    return { tenantId, manifest };
  }

  /** The active retention policy — windows per data class — for the admin compliance view. */
  policyView(actor: Principal): {
    purgeable: typeof PURGEABLE_TABLES;
    neverPurged: readonly string[];
  } {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Retention policy review requires an administrator');
    }
    return { purgeable: PURGEABLE_TABLES, neverPurged: APPEND_ONLY_TABLES };
  }
}

@ApiTags('retention')
@Controller({ path: 'retention', version: '1' })
@UseGuards(JwtAuthGuard)
class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get('policy')
  policy(@CurrentUser() user: Principal) {
    return this.retention.policyView(user);
  }

  @Post('purge')
  purge(@CurrentUser() user: Principal) {
    return this.retention.runPurge(user);
  }

  @Post('offboard/:tenantId')
  offboard(@CurrentUser() user: Principal, @Param('tenantId') tenantId: string) {
    return this.retention.offboardTenant(user, tenantId);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [RetentionController],
  providers: [RetentionService],
  exports: [RetentionService],
})
export class RetentionModule {}
