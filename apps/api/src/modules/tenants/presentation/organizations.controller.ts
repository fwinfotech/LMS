import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ForbiddenError, normalizePageParams } from '@repo/shared-kernel';

import { Audit } from '../../../common/audit/audit.decorator';
import { PageQueryDto } from '../../../common/pagination/page-query.dto';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { TenantService } from '../application/tenant.service';
import {
  BrandingDto,
  CreateDepartmentDto,
  CreateOrganizationDto,
  SetPolicyDto,
  UpdateProfileDto,
} from './organizations.dto';

/**
 * Tenant-lifecycle + org-settings surface. Authenticated (JwtAuthGuard) and authorized per route (review
 * C1 — this controller previously shipped with no guard at all, leaving every route publicly callable):
 *
 *   - Platform actions (create / list-all / suspend / archive a tenant) → `super_admin` only.
 *   - Org-scoped settings (profile, branding, departments, policies) → `super_admin`, or an org_admin of
 *     THAT org for writes / any member of that org for reads. The actor's `tenantId` must match `:id`.
 */
@ApiTags('organizations')
@UseGuards(JwtAuthGuard)
@Controller({ path: 'organizations', version: '1' })
export class OrganizationsController {
  constructor(
    private readonly service: TenantService,
    private readonly policy: PolicyService,
  ) {}

  // --- platform administration (super_admin only) ---
  @Post()
  @Audit('organization.created')
  create(@CurrentUser() user: Principal, @Body() dto: CreateOrganizationDto) {
    this.requirePlatform(user);
    return this.service.createOrganization(dto);
  }

  @Get()
  list(@CurrentUser() user: Principal, @Query() q: PageQueryDto) {
    this.requirePlatform(user);
    const { page, limit } = normalizePageParams({ page: q.page, limit: q.limit });
    return this.service.listOrganizations(page, limit);
  }

  @Post(':id/suspend')
  @Audit('organization.suspended')
  suspend(@CurrentUser() user: Principal, @Param('id') id: string) {
    this.requirePlatform(user);
    return this.service.changeStatus(id, 'suspended');
  }

  @Post(':id/archive')
  @Audit('organization.archived')
  archive(@CurrentUser() user: Principal, @Param('id') id: string) {
    this.requirePlatform(user);
    return this.service.changeStatus(id, 'archived');
  }

  // --- organization-scoped (super_admin, or a member/admin of that org) ---
  @Get(':id')
  get(@CurrentUser() user: Principal, @Param('id') id: string) {
    this.requireView(user, id);
    return this.service.getOrganization(id);
  }

  @Patch(':id')
  @Audit('organization.profile_updated')
  update(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: UpdateProfileDto) {
    this.requireManage(user, id);
    return this.service.updateProfile(id, dto);
  }

  @Patch(':id/branding')
  @Audit('organization.branding_updated')
  updateBranding(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: BrandingDto,
  ) {
    this.requireManage(user, id);
    return this.service.updateBranding(id, dto);
  }

  @Get(':id/departments')
  listDepartments(@CurrentUser() user: Principal, @Param('id') id: string) {
    this.requireView(user, id);
    return this.service.listDepartments(id);
  }

  @Post(':id/departments')
  @Audit('department.created')
  createDepartment(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: CreateDepartmentDto,
  ) {
    this.requireManage(user, id);
    return this.service.createDepartment(id, dto.name, dto.parentId ?? null);
  }

  @Delete(':id/departments/:deptId')
  @Audit('department.removed')
  removeDepartment(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Param('deptId') deptId: string,
  ) {
    this.requireManage(user, id);
    return this.service.removeDepartment(id, deptId);
  }

  @Get(':id/policies')
  getPolicies(@CurrentUser() user: Principal, @Param('id') id: string) {
    this.requireView(user, id);
    return this.service.getPolicies(id);
  }

  @Put(':id/policies/:key')
  @Audit('organization.policy_set')
  setPolicy(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Param('key') key: string,
    @Body() dto: SetPolicyDto,
  ) {
    this.requireManage(user, id);
    return this.service.setPolicy(id, key, dto.value);
  }

  private requirePlatform(user: Principal): void {
    if (!this.policy.canAdministerPlatform(user)) {
      throw new ForbiddenError('Platform tenant administration requires super_admin');
    }
  }

  private requireManage(user: Principal, orgId: string): void {
    if (!this.policy.canManageOrganization(user, orgId)) {
      throw new ForbiddenError('Managing this organization requires org_admin (or super_admin)');
    }
  }

  private requireView(user: Principal, orgId: string): void {
    if (!this.policy.canViewOrganization(user, orgId)) {
      throw new ForbiddenError('Access to this organization is denied');
    }
  }
}
