import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { TenantService } from './application/tenant.service';
import {
  PrismaDepartmentRepository,
  PrismaPolicyRepository,
  PrismaTenantRepository,
} from './infrastructure/prisma-tenancy.repository';
import { OrganizationsController } from './presentation/organizations.controller';
import { DEPARTMENT_REPOSITORY, POLICY_REPOSITORY, TENANT_REPOSITORY } from './tenants.tokens';

@Module({
  // AuthModule provides JwtAuthGuard + PolicyService for the now-authenticated OrganizationsController (C1).
  imports: [AuthModule],
  controllers: [OrganizationsController],
  providers: [
    TenantService,
    { provide: TENANT_REPOSITORY, useClass: PrismaTenantRepository },
    { provide: DEPARTMENT_REPOSITORY, useClass: PrismaDepartmentRepository },
    { provide: POLICY_REPOSITORY, useClass: PrismaPolicyRepository },
  ],
  // POLICY_REPOSITORY is exported so 036 (minor-guardian) can read the minorAgeThreshold /
  // guardianAssuranceLevel / minorBannedCategoriesExtra policies it seeds into the catalog.
  exports: [TenantService, POLICY_REPOSITORY],
})
export class TenancyModule {}
