import { Controller, Get, Header, Param, ParseBoolPipe, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { type Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { GradebookService } from '../application/gradebook.service';

/**
 * Instructor gradebook & cohort dashboard routes (046, Art. X). Thin: every route delegates straight
 * to {@link GradebookService}, where ALL authorization (role-gate + course-ownership) lives (Art. V).
 * All routes are GET (read-only/idempotent); the export's only side effect is an append-only audit
 * record, so no `Idempotency-Key` is needed. `includeWithdrawn` (default false) is parsed/validated at
 * the boundary (FR-013).
 */
@ApiTags('gradebook')
@Controller({ path: 'gradebook/courses/:courseId', version: '1' })
@UseGuards(JwtAuthGuard)
export class GradebookController {
  constructor(private readonly gradebook: GradebookService) {}

  @Get('roster')
  roster(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Query('includeWithdrawn', new ParseBoolPipe({ optional: true })) includeWithdrawn = false,
  ) {
    return this.gradebook
      .roster(user, courseId, { includeWithdrawn })
      .then((entries) => ({ courseId, entries }));
  }

  @Get('grid')
  grid(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Query('includeWithdrawn', new ParseBoolPipe({ optional: true })) includeWithdrawn = false,
  ) {
    return this.gradebook.grid(user, courseId, { includeWithdrawn });
  }

  @Get('cohort')
  cohort(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.gradebook.cohort(user, courseId);
  }

  @Get('learners/:learnerId')
  learner(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('learnerId') learnerId: string,
  ) {
    return this.gradebook.learnerDrilldown(user, courseId, learnerId);
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  export(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Query('includeWithdrawn', new ParseBoolPipe({ optional: true })) includeWithdrawn = false,
  ) {
    return this.gradebook.exportCsv(user, courseId, { includeWithdrawn });
  }
}
