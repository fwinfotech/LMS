import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentActor } from '../common/decorators/current-actor.decorator';
import type { RequestActor } from '../common/request-actor';
import { OrgScoped } from '../rbac/org-scoped.decorator';
import { RequirePermission } from '../rbac/require-permission.decorator';
import {
  AutoAdmitRuleListResponseDto,
  AutoAdmitRuleResponseDto,
  CreateAutoAdmitRuleDto,
  CreatePreScreeningGrantDto,
  PreScreeningGrantListResponseDto,
  PreScreeningGrantResponseDto,
  UpdateAutoAdmitRuleDto,
} from './dto/policy.dto';
import { PolicyService } from './policy.service';

/**
 * T063 — org-wide auto-admit rule CRUD (policy.md). Meeting-scoped rules and
 * pre-screening grants live on {@link MeetingPolicyController}.
 */
@ApiTags('lobby')
@Controller('conferencing/orgs/:orgId/lobby/auto-admit-rules')
export class PolicyController {
  constructor(private readonly policy: PolicyService) {}

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create an org-wide auto-admit rule (FR-016)' })
  @ApiCreatedResponse({ type: AutoAdmitRuleResponseDto })
  async create(
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateAutoAdmitRuleDto,
  ): Promise<AutoAdmitRuleResponseDto> {
    const rule = await this.policy.createRule(actor, null, dto);
    return { rule };
  }

  @OrgScoped()
  @RequirePermission('lobby:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List org-wide auto-admit rules' })
  @ApiOkResponse({ type: AutoAdmitRuleListResponseDto })
  async list(@CurrentActor() actor: RequestActor): Promise<AutoAdmitRuleListResponseDto> {
    const items = await this.policy.listRules(actor, null);
    return { items };
  }

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Patch(':ruleId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'ruleId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Update an org-wide auto-admit rule' })
  @ApiOkResponse({ type: AutoAdmitRuleResponseDto })
  async update(
    @CurrentActor() actor: RequestActor,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateAutoAdmitRuleDto,
  ): Promise<AutoAdmitRuleResponseDto> {
    const rule = await this.policy.updateRule(actor, null, ruleId, dto);
    return { rule };
  }

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Delete(':ruleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'ruleId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Delete an org-wide auto-admit rule' })
  async remove(
    @CurrentActor() actor: RequestActor,
    @Param('ruleId') ruleId: string,
  ): Promise<void> {
    await this.policy.deleteRule(actor, null, ruleId);
  }
}

/**
 * T063/T084 — meeting-scoped auto-admit rules + pre-screening grants (policy.md).
 */
@ApiTags('lobby')
@Controller('conferencing/orgs/:orgId/meetings/:meetingId/lobby')
export class MeetingPolicyController {
  constructor(private readonly policy: PolicyService) {}

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Post('auto-admit-rules')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create a meeting-scoped auto-admit rule (FR-016)' })
  @ApiCreatedResponse({ type: AutoAdmitRuleResponseDto })
  async createRule(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Body() dto: CreateAutoAdmitRuleDto,
  ): Promise<AutoAdmitRuleResponseDto> {
    const rule = await this.policy.createRule(actor, meetingId, dto);
    return { rule };
  }

  @OrgScoped()
  @RequirePermission('lobby:read')
  @Get('auto-admit-rules')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List rules visible to the meeting (org-wide + meeting-specific)' })
  @ApiOkResponse({ type: AutoAdmitRuleListResponseDto })
  async listRules(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<AutoAdmitRuleListResponseDto> {
    const items = await this.policy.listRules(actor, meetingId);
    return { items };
  }

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Patch('auto-admit-rules/:ruleId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'ruleId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Update a meeting-scoped auto-admit rule' })
  @ApiOkResponse({ type: AutoAdmitRuleResponseDto })
  async updateRule(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateAutoAdmitRuleDto,
  ): Promise<AutoAdmitRuleResponseDto> {
    const rule = await this.policy.updateRule(actor, meetingId, ruleId, dto);
    return { rule };
  }

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Delete('auto-admit-rules/:ruleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'ruleId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Delete a meeting-scoped auto-admit rule' })
  async removeRule(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('ruleId') ruleId: string,
  ): Promise<void> {
    await this.policy.deleteRule(actor, meetingId, ruleId);
  }

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Post('prescreening-grants')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Grant an assistant pre-screening authority (FR-019b)' })
  @ApiCreatedResponse({ type: PreScreeningGrantResponseDto })
  async grant(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Body() dto: CreatePreScreeningGrantDto,
  ): Promise<PreScreeningGrantResponseDto> {
    const grant = await this.policy.grant(actor, meetingId, dto);
    return { grant };
  }

  @OrgScoped()
  @RequirePermission('lobby:read')
  @Get('prescreening-grants')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List live pre-screening grants' })
  @ApiOkResponse({ type: PreScreeningGrantListResponseDto })
  async listGrants(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<PreScreeningGrantListResponseDto> {
    const items = await this.policy.listGrants(actor, meetingId);
    return { items };
  }

  @OrgScoped()
  @RequirePermission('lobby:policy:manage')
  @Delete('prescreening-grants/:grantId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'grantId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a pre-screening grant (authority ends immediately, FR-025a)' })
  async revokeGrant(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('grantId') grantId: string,
  ): Promise<void> {
    await this.policy.revokeGrant(actor, meetingId, grantId);
  }
}
