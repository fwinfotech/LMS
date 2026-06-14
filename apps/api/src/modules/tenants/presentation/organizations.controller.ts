import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { normalizePageParams } from '@repo/shared-kernel';

import { Audit } from '../../../common/audit/audit.decorator';
import { PageQueryDto } from '../../../common/pagination/page-query.dto';
import { TenantService } from '../application/tenant.service';
import {
  BrandingDto,
  CreateDepartmentDto,
  CreateOrganizationDto,
  SetPolicyDto,
  UpdateProfileDto,
} from './organizations.dto';

@ApiTags('organizations')
@Controller({ path: 'organizations', version: '1' })
export class OrganizationsController {
  constructor(private readonly service: TenantService) {}

  // --- platform-admin (authorization gating arrives with 008) ---
  @Post()
  @Audit('organization.created')
  create(@Body() dto: CreateOrganizationDto) {
    return this.service.createOrganization(dto);
  }

  @Get()
  list(@Query() q: PageQueryDto) {
    const { page, limit } = normalizePageParams({ page: q.page, limit: q.limit });
    return this.service.listOrganizations(page, limit);
  }

  @Post(':id/suspend')
  @Audit('organization.suspended')
  suspend(@Param('id') id: string) {
    return this.service.changeStatus(id, 'suspended');
  }

  @Post(':id/archive')
  @Audit('organization.archived')
  archive(@Param('id') id: string) {
    return this.service.changeStatus(id, 'archived');
  }

  // --- organization-scoped ---
  @Get(':id')
  get(@Param('id') id: string) {
    return this.service.getOrganization(id);
  }

  @Patch(':id')
  @Audit('organization.profile_updated')
  update(@Param('id') id: string, @Body() dto: UpdateProfileDto) {
    return this.service.updateProfile(id, dto);
  }

  @Patch(':id/branding')
  @Audit('organization.branding_updated')
  updateBranding(@Param('id') id: string, @Body() dto: BrandingDto) {
    return this.service.updateBranding(id, dto);
  }

  @Get(':id/departments')
  listDepartments(@Param('id') id: string) {
    return this.service.listDepartments(id);
  }

  @Post(':id/departments')
  @Audit('department.created')
  createDepartment(@Param('id') id: string, @Body() dto: CreateDepartmentDto) {
    return this.service.createDepartment(id, dto.name, dto.parentId ?? null);
  }

  @Delete(':id/departments/:deptId')
  @Audit('department.removed')
  removeDepartment(@Param('id') id: string, @Param('deptId') deptId: string) {
    return this.service.removeDepartment(id, deptId);
  }

  @Get(':id/policies')
  getPolicies(@Param('id') id: string) {
    return this.service.getPolicies(id);
  }

  @Put(':id/policies/:key')
  @Audit('organization.policy_set')
  setPolicy(@Param('id') id: string, @Param('key') key: string, @Body() dto: SetPolicyDto) {
    return this.service.setPolicy(id, key, dto.value);
  }
}
