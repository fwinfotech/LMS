import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ForbiddenError } from '@repo/shared-kernel';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { CompletenessService } from '../application/completeness.service';
import type { CompletenessReport } from '../domain/check-completeness';

/**
 * Compliance completeness report (037, FR-002/014). Returns which personal-data stores are covered,
 * uncovered, exempt, or orphan-exempt for the compliance dashboard. Org-scoped compliance authority
 * only (008) — else 403. The same check runs as a startup assertion and in `test:invariants:gate`.
 */
@ApiTags('data-rights')
@Controller({ path: 'data-rights', version: '1' })
@UseGuards(JwtAuthGuard)
export class CompletenessController {
  constructor(
    private readonly completeness: CompletenessService,
    private readonly policy: PolicyService,
  ) {}

  @Get('completeness')
  report(@CurrentUser() user: Principal): CompletenessReport {
    if (!this.policy.canManageMembers(user, user.tenantId)) {
      throw new ForbiddenError('Completeness review requires org-scoped compliance authority');
    }
    return this.completeness.check();
  }
}
