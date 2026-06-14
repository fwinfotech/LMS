import { Controller, Get, Injectable, Module, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';
import { ForbiddenError } from '@repo/shared-kernel';

import { verifyAuditChain } from '../../common/audit/prisma-audit.adapter';
import type { Principal } from '../auth/application/policy.service';
import { PolicyService } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';

const db = () => getClient('primary');

/** Audit review (025). Admin-only, redacted (no PII payload) reads + tamper-evidence verification. */
@Injectable()
export class AuditService {
  constructor(private readonly policy: PolicyService) {}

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
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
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
  imports: [AuthModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
