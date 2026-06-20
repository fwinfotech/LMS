import { Controller, Get, Inject, Injectable, Module, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';
import { ForbiddenError } from '@repo/shared-kernel';

import { verifyAuditChain } from '../../common/audit/prisma-audit.adapter';
import type { Principal } from '../auth/application/policy.service';
import { PolicyService } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { ConsentModule } from '../consent/consent.module';
import { resolveAuditPage } from '../data-rights-completeness/application/audit-reference-resolution';
import { ERASED_SUBJECT_REFERENCE_PORT } from '../data-rights-completeness/data-rights-completeness.tokens';
import type { ErasedSubjectReferencePort } from '../data-rights-completeness/domain/erased-subject-reference';

const db = () => getClient('primary');

/**
 * Audit review (025). Admin-only, redacted (no PII payload) reads + tamper-evidence verification.
 * 037: an `actorId` belonging to an erased subject is resolved to its stable pseudonym at projection
 * time (FR-009) — the stored append-only row and its hash are never mutated (Art. II/IX).
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly policy: PolicyService,
    @Inject(ERASED_SUBJECT_REFERENCE_PORT)
    private readonly references: ErasedSubjectReferencePort,
  ) {}

  async list(actor: Principal, filter: { action?: string; resource?: string }) {
    this.assertAdmin(actor);
    const rows = await db().auditLog.findMany({
      where: {
        tenantId: actor.tenantId,
        ...(filter.action !== undefined ? { action: filter.action } : {}),
        ...(filter.resource !== undefined ? { resource: filter.resource } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      // payload deliberately omitted — admins review actions without seeing personal data (FR).
      select: {
        id: true,
        action: true,
        actorId: true,
        resource: true,
        resourceId: true,
        createdAt: true,
      },
    });
    const projected = rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
    // Resolve erased-subject references to their pseudonym on read (037, FR-009).
    return resolveAuditPage(actor.tenantId, projected, this.references);
  }

  async verify(actor: Principal) {
    this.assertAdmin(actor);
    return verifyAuditChain(actor.tenantId);
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Audit review requires an administrator');
    }
  }
}

@ApiTags('audit')
@Controller({ path: 'audit', version: '1' })
@UseGuards(JwtAuthGuard)
class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(
    @CurrentUser() user: Principal,
    @Query('action') action?: string,
    @Query('resource') resource?: string,
  ) {
    return this.audit.list(user, {
      ...(action !== undefined ? { action } : {}),
      ...(resource !== undefined ? { resource } : {}),
    });
  }

  @Get('verify')
  verify(@CurrentUser() user: Principal) {
    return this.audit.verify(user);
  }
}

@Module({
  // ConsentModule binds + exports ERASED_SUBJECT_REFERENCE_PORT (037) — consumed for resolve-on-read.
  imports: [AuthModule, ConsentModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
