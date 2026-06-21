import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { AppException } from '../common/app.exception.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  RETENTION_DATA_CLASSES,
  RetentionItemDto,
  RetentionListDto,
  UpdateRetentionDto,
  type RetentionDataClassValue,
} from './dto/retention.dto.js';
import { RetentionService } from './retention.service.js';

/**
 * T027 — the per-data-class retention surface (US4; contracts/retention.md). GET lists
 * all five classes (value + source + bounds); PUT :dataClass upserts one class
 * (mutating + privileged → MFA gate) and audits in-tx. Foreign org → NOT_FOUND;
 * unknown dataClass → 404; non-Owner/Admin → 403 (recorded).
 */
@ApiTags('admin')
@Controller('orgs/:orgId/admin/retention')
export class RetentionController {
  constructor(private readonly service: RetentionService) {}

  @OrgScoped()
  @RequirePermission('retention:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List per-data-class retention values (+ bounds)' })
  @ApiOkResponse({ type: RetentionListDto })
  async list(): Promise<RetentionListDto> {
    return this.service.list();
  }

  @OrgScoped()
  @RequirePermission('retention:manage')
  @Put(':dataClass')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'dataClass', enum: RETENTION_DATA_CLASSES })
  @ApiOperation({ summary: 'Set one data class retention value (audited, MFA-gated)' })
  @ApiOkResponse({ type: RetentionItemDto })
  async update(
    @Req() request: ActorRequest,
    @Param('dataClass') dataClassParam: string,
    @Body() dto: UpdateRetentionDto,
  ): Promise<RetentionItemDto> {
    const dataClass = parseDataClass(dataClassParam);
    return this.service.update(dataClass, dto, requireAccountId(request));
  }
}

/** Validate the path param — an unknown class is NOT_FOUND (no such resource). */
function parseDataClass(value: string): RetentionDataClassValue {
  if ((RETENTION_DATA_CLASSES as readonly string[]).includes(value)) {
    return value as RetentionDataClassValue;
  }
  throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Unknown data class');
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('retention PUT reached without an authenticated account');
  }
  return accountId;
}
