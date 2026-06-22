import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { ConflictService, StatusFilter } from '@repo/conflicts';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { CONFLICT_SERVICE } from '../workspace.tokens';

const STATUS_VALUES: readonly StatusFilter[] = ['open', 'resolved', 'all'];
const CHOICE_VALUES = ['mine', 'theirs', 'merge'] as const;

/**
 * Durable conflict inbox (052, US1) — ported verbatim from `conflict-routes.ts` (Task 6 / M9 proof
 * slice). Same contract: GET /v1/conflicts (status-filtered list) + POST /v1/conflicts/:id/resolve
 * (idempotent, workspace-scoped). VERSION_NEUTRAL keeps the literal /v1/* paths. The workspace guard
 * resolves the server principal; authorize() gates the action; the service enforces workspace scoping
 * (a foreign/unknown id is NotFound, never a leak).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class ConflictController {
  constructor(@Inject(CONFLICT_SERVICE) private readonly conflicts: ConflictService) {}

  @Get('v1/conflicts')
  async list(@CurrentPrincipal() p: Principal, @Query('status') status?: string) {
    authorize(p, 'conflict:read');
    const filter: StatusFilter = status === undefined ? 'open' : (status as StatusFilter);
    if (!STATUS_VALUES.includes(filter)) {
      throw new ValidationFailedError('Invalid status filter', { field: 'status' });
    }
    return envelope(await this.conflicts.list(p.workspaceId, filter));
  }

  @Post('v1/conflicts/:id/resolve')
  @HttpCode(200) // NovaFlow contract returns 200 (idempotent resolve), not NestJS's POST-default 201
  async resolve(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body() body: { choice?: string; value?: unknown },
  ) {
    authorize(p, 'conflict:resolve');
    const choice = body?.choice;
    if (choice === undefined || !(CHOICE_VALUES as readonly string[]).includes(choice)) {
      throw new ValidationFailedError('A resolution requires a valid choice', { field: 'choice' });
    }
    if (choice === 'merge' && body.value === undefined) {
      throw new ValidationFailedError('A merge resolution requires a chosen value', { field: 'value' });
    }
    const resolution = choice === 'merge' ? ({ merge: body.value } as const) : (choice as 'mine' | 'theirs');
    return envelope(await this.conflicts.resolve(p.workspaceId, id, resolution, p.accountId));
  }
}
