import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AssessmentsService } from '../../assessments/application/assessments.service';
import type { Principal } from '../../auth/application/policy.service';
import { atLeast } from '../../auth/domain/role';
import { QuestionBankForbiddenError } from '../../question-bank/domain/errors';
import type { RubricRepository } from '../domain/ports';
import type { RubricData, RubricGridInput } from '../domain/rubric';
import { validateRubricGrid } from '../domain/rubric';
import { RUBRIC_REPOSITORY } from '../rubrics.tokens';

const rubricView = (r: RubricData) => ({
  id: r.id,
  name: r.name,
  criteria: r.criteria.map((c) => ({
    id: c.id,
    label: c.label,
    weight: c.weight,
    position: c.position,
    levels: c.levels.map((l) => ({
      id: l.id,
      label: l.label,
      points: l.points,
      position: l.position,
    })),
  })),
});

/**
 * 044 rubrics (FR-012/013/018). Reusable criteria × levels grids, owner/admin-authored, attachable to an
 * assessment or question. CRUD + attach; grading itself lives in GradingService.rubricGrade. No HTTP/SQL.
 */
@Injectable()
export class RubricsService {
  constructor(
    @Inject(RUBRIC_REPOSITORY) private readonly repo: RubricRepository,
    private readonly assessments: AssessmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private assertAuthor(actor: Principal): void {
    if (!atLeast(actor.role, 'instructor')) throw new QuestionBankForbiddenError();
  }

  async create(actor: Principal, input: RubricGridInput) {
    this.assertAuthor(actor);
    const grid = validateRubricGrid(input);
    const r = await this.repo.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      authorId: actor.accountId,
      grid,
      now: this.clock.now(),
    });
    return rubricView(r);
  }

  async get(actor: Principal, id: string) {
    const r = await this.repo.findById(actor.tenantId, id);
    if (!r) throw new NotFoundError('Rubric not found');
    return rubricView(r);
  }

  async list(actor: Principal, page = 1, pageSize = 20) {
    const p = Math.max(1, page);
    const ps = Math.min(100, Math.max(1, pageSize));
    const { items, total } = await this.repo.list(actor.tenantId, p, ps);
    return { items: items.map(rubricView), page: p, pageSize: ps, total };
  }

  async replaceGrid(actor: Principal, id: string, input: RubricGridInput) {
    this.assertAuthor(actor);
    const existing = await this.repo.findById(actor.tenantId, id);
    if (!existing) throw new NotFoundError('Rubric not found');
    const grid = validateRubricGrid(input);
    const r = await this.repo.replaceGrid(actor.tenantId, id, grid, this.clock.now());
    return rubricView(r);
  }

  async softDelete(actor: Principal, id: string) {
    this.assertAuthor(actor);
    const existing = await this.repo.findById(actor.tenantId, id);
    if (!existing) throw new NotFoundError('Rubric not found');
    await this.repo.softDelete(actor.tenantId, id, this.clock.now());
  }

  /** Attach a rubric at the assessment level (+ requireRubric mandate). Owner/admin via AssessmentsService. */
  async attachToAssessment(
    actor: Principal,
    assessmentId: string,
    rubricId: string,
    requireRubric: boolean,
  ) {
    this.assertAuthor(actor);
    const r = await this.repo.findById(actor.tenantId, rubricId);
    if (!r) throw new NotFoundError('Rubric not found');
    return this.assessments.attachRubric(actor, assessmentId, rubricId, requireRubric);
  }

  /** Read a rubric's full data (used by GradingService.rubricGrade). Tenant-scoped. */
  async getData(tenantId: string, id: string): Promise<RubricData | null> {
    return this.repo.findById(tenantId, id);
  }
}
