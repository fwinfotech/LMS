import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { ProgramsService } from '../application/programs.service';
import {
  CreateProgramDto,
  SetCompetenciesDto,
  SetMembersDto,
  SetPrerequisitesDto,
  UpdateProgramDto,
} from './programs.dto';

/**
 * 051 — programs REST surface (authoring + learner) under JWT auth. Thin: it delegates to
 * `ProgramsService` which holds the policy + domain rules (Art. III/V). DTOs are validated by the global
 * `ValidationPipe` (whitelist + forbidNonWhitelisted). Non-idempotent authoring/enroll POSTs accept an
 * `Idempotency-Key` header (Art. X — handled by the platform interceptor).
 */
@ApiTags('programs')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class ProgramsController {
  constructor(private readonly programs: ProgramsService) {}

  // ── Authoring ──
  @Post('programs')
  @HttpCode(201)
  create(@CurrentUser() user: Principal, @Body() dto: CreateProgramDto) {
    return this.programs.create(user, { title: dto.title, description: dto.description });
  }

  @Patch('programs/:id')
  update(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: UpdateProgramDto) {
    return this.programs.update(user, id, { title: dto.title, description: dto.description });
  }

  @Put('programs/:id/members')
  setMembers(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: SetMembersDto) {
    return this.programs.setMembers(user, id, dto.members);
  }

  @Put('programs/:id/prerequisites')
  setPrerequisites(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: SetPrerequisitesDto,
  ) {
    return this.programs.setPrerequisites(user, id, dto.prerequisites);
  }

  @Put('programs/:id/competencies')
  setCompetencies(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: SetCompetenciesDto,
  ) {
    return this.programs.setCompetencies(user, id, dto.competencies);
  }

  @Post('programs/:id/publish')
  @HttpCode(200)
  publish(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.programs.publish(user, id);
  }

  @Post('programs/:id/unpublish')
  @HttpCode(200)
  unpublish(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.programs.unpublish(user, id);
  }

  // ── Learner ──
  @Post('programs/:id/enroll')
  @HttpCode(200)
  enroll(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.programs.enroll(user, id);
  }

  @Get('programs/:id/progress')
  progress(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.programs.getProgress(user, id);
  }

  @Get('me/program-credentials')
  myCredentials(@CurrentUser() user: Principal) {
    return this.programs.getMyCredentials(user);
  }
}
