import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import {
  MemberNotEligibleError,
  NonMemberPrerequisiteError,
  ProgramForbiddenError,
  ProgramNotDraftError,
  ProgramNotEnrollableError,
  ProgramNotFoundError,
} from '../domain/errors';
import type {
  CourseCompletionPort,
  CourseLookupPort,
  EnrollmentGrantPort,
  ProgramCredentialRepositoryPort,
  ProgramDetail,
  ProgramEnrollmentRepositoryPort,
  ProgramRepositoryPort,
} from '../domain/ports';
import { Program, type ProgramSnapshot } from '../domain/program';
import {
  composeProgress,
  type ProgramProgress,
  unlockedMemberCourseIds,
} from '../domain/program-progress';
import { assertNoCycle, isProgramComplete } from '../domain/value-objects';
import {
  COURSE_COMPLETION,
  COURSE_LOOKUP,
  ENROLLMENT_GRANT,
  PROGRAM_CREDENTIAL_REPOSITORY,
  PROGRAM_ENROLLMENT_REPOSITORY,
  PROGRAM_REPOSITORY,
} from '../programs.tokens';

export interface ProgramView {
  id: string;
  title: string;
  description: string;
  lifecycleState: string;
  ownerId: string;
  publishedAt: string | null;
  members: { courseId: string; position: number; required: boolean }[];
}

const view = (s: ProgramSnapshot): ProgramView => ({
  id: s.id,
  title: s.title,
  description: s.description,
  lifecycleState: s.lifecycleState,
  ownerId: s.ownerId,
  publishedAt: s.publishedAt?.toISOString() ?? null,
  members: s.members.map((m) => ({ ...m })),
});

/**
 * 051 — Program authoring, enrollment, progress, and the latched program-completion credential.
 * No HTTP/SQL here (Art. III): the service orchestrates domain + ports only.
 */
@Injectable()
export class ProgramsService {
  constructor(
    @Inject(PROGRAM_REPOSITORY) private readonly repo: ProgramRepositoryPort,
    @Inject(PROGRAM_ENROLLMENT_REPOSITORY)
    private readonly enrollments: ProgramEnrollmentRepositoryPort,
    @Inject(PROGRAM_CREDENTIAL_REPOSITORY)
    private readonly credentials: ProgramCredentialRepositoryPort,
    @Inject(COURSE_LOOKUP) private readonly courses: CourseLookupPort,
    @Inject(COURSE_COMPLETION) private readonly completion: CourseCompletionPort,
    @Inject(ENROLLMENT_GRANT) private readonly grant: EnrollmentGrantPort,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  // ── Authoring ────────────────────────────────────────────────────────────────────────────────────

  async create(
    actor: Principal,
    input: { title: string; description?: string },
  ): Promise<ProgramView> {
    this.assertCanAuthor(actor, { tenantId: actor.tenantId, ownerId: actor.accountId });
    const program = Program.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      ownerId: actor.accountId,
      title: input.title,
      description: input.description,
    });
    await this.repo.create(program);
    return view(program.snapshot());
  }

  async update(
    actor: Principal,
    programId: string,
    input: { title?: string; description?: string },
  ): Promise<ProgramView> {
    const program = await this.loadOwned(actor, programId);
    program.updateMetadata(input);
    await this.repo.save(program);
    return this.viewDetail(actor.tenantId, programId);
  }

  async setMembers(
    actor: Principal,
    programId: string,
    members: readonly { courseId: string; required?: boolean }[],
  ): Promise<ProgramView> {
    const program = await this.loadOwned(actor, programId);
    if (!program.isDraft) throw new ProgramNotDraftError();
    // Validate every member is eligible (exists, published, same tenant) — FR-002.
    for (const m of members) {
      if (!(await this.courses.isPublishedInTenant(actor.tenantId, m.courseId))) {
        throw new MemberNotEligibleError(m.courseId);
      }
    }
    program.setMembers(members); // gap-free positions, duplicate-free (domain)
    await this.repo.replaceMembers(actor.tenantId, programId, program.snapshot().members);
    return this.viewDetail(actor.tenantId, programId);
  }

  async setPrerequisites(
    actor: Principal,
    programId: string,
    edges: readonly { courseId: string; requiresCourseId: string }[],
  ): Promise<ProgramView> {
    const detail = await this.loadDetailOwned(actor, programId);
    if (!detail.program.isDraft) throw new ProgramNotDraftError();
    const memberIds = new Set(detail.program.memberCourseIds);
    assertNoCycle(edges, memberIds); // 422 non-member endpoint / 409 cycle
    await this.repo.replacePrerequisites(actor.tenantId, programId, edges);
    return this.viewDetail(actor.tenantId, programId);
  }

  async setCompetencies(
    actor: Principal,
    programId: string,
    competencies: readonly { name: string; courseIds: string[] }[],
  ): Promise<ProgramView> {
    const detail = await this.loadDetailOwned(actor, programId);
    const memberIds = new Set(detail.program.memberCourseIds);
    for (const c of competencies) {
      for (const cid of c.courseIds) {
        if (!memberIds.has(cid)) {
          throw new NonMemberPrerequisiteError(
            `Competency "${c.name}" maps course ${cid}, which is not a member of the program`,
          );
        }
      }
    }
    await this.repo.replaceCompetencies(actor.tenantId, programId, competencies);
    return this.viewDetail(actor.tenantId, programId);
  }

  async publish(actor: Principal, programId: string): Promise<ProgramView> {
    // loadDetailOwned validates author authz AND rehydrates the persisted member set, which the
    // required-content rule needs.
    const detail = await this.loadDetailOwned(actor, programId);
    const wasPublished = detail.program.lifecycleState === 'published';
    detail.program.publish(this.clock.now()); // throws if required-content unmet; no-op if already published
    await this.repo.save(detail.program); // appends ProgramPublished to the outbox in the same tx
    if (!wasPublished) {
      // first publish only — re-publish is an idempotent no-op (no event, no audit)
      await this.audit.record({
        action: 'program.published',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'program',
        resourceId: programId,
        metadata: { programId },
        occurredAt: this.clock.now(),
      });
    }
    return view(detail.program.snapshot());
  }

  async unpublish(actor: Principal, programId: string): Promise<ProgramView> {
    const program = await this.loadOwned(actor, programId);
    program.unpublish();
    await this.repo.save(program);
    return this.viewDetail(actor.tenantId, programId);
  }

  // ── Learner ──────────────────────────────────────────────────────────────────────────────────────

  async enroll(
    actor: Principal,
    programId: string,
  ): Promise<{ id: string; programId: string; status: string; enrolledAt: string }> {
    const detail = await this.repo.findDetail(actor.tenantId, programId);
    if (!detail) throw new ProgramNotFoundError();
    if (detail.program.lifecycleState !== 'published') throw new ProgramNotEnrollableError();

    const learner = actor.accountId;
    const existing = await this.enrollments.findByLearnerProgram(
      actor.tenantId,
      programId,
      learner,
    );
    const enrollment =
      existing ??
      (await this.enrollments.create({
        id: this.ids.uuid(),
        tenantId: actor.tenantId,
        programId,
        learnerId: learner,
        enrolledAt: this.clock.now(),
      }));

    // Lazily grant per-course access to every currently-unlocked member (FR-007 — a gated member is
    // never granted; access always flows through 015 via the grant port).
    await this.grantUnlocked(actor.tenantId, learner, detail);

    return {
      id: enrollment.id,
      programId: enrollment.programId,
      status: enrollment.status,
      enrolledAt: enrollment.enrolledAt.toISOString(),
    };
  }

  async getProgress(actor: Principal, programId: string): Promise<ProgramProgress> {
    const detail = await this.repo.findDetail(actor.tenantId, programId);
    if (!detail) throw new ProgramNotFoundError();
    const learner = actor.accountId;
    const enrolled = await this.enrollments.findByLearnerProgram(
      actor.tenantId,
      programId,
      learner,
    );
    if (!enrolled || enrolled.status !== 'active') {
      throw new ProgramForbiddenError('You are not enrolled in this program');
    }
    const completed = await this.completion.completedCourseIds(actor.tenantId, learner);
    return composeProgress(
      detail.program.snapshot().members,
      detail.prerequisites,
      detail.competencies,
      completed,
    );
  }

  async getMyCredentials(actor: Principal) {
    const rows = await this.credentials.listByLearner(actor.tenantId, actor.accountId);
    return rows.map((c) => ({
      id: c.id,
      programId: c.programId,
      serial: c.serial,
      issuedAt: c.issuedAt.toISOString(),
    }));
  }

  // ── Completion (driven by the CourseCompleted consumer) ──────────────────────────────────────────

  /**
   * Recompute a learner's standing for every program that contains `courseId`: grant newly-unlocked
   * members (via 015), and — once the REQUIRED set is complete — issue exactly one latched
   * `ProgramCredential` (FR-012/018). A program for which a credential already exists is a no-op
   * (latch, INV-6). Idempotent under redelivery (read-before-create + catch-and-return-winner).
   */
  async evaluateCompletion(tenantId: string, learnerId: string, courseId: string): Promise<void> {
    const affected = await this.repo.findProgramsContainingCourse(tenantId, courseId);
    if (affected.length === 0) return;
    const completed = await this.completion.completedCourseIds(tenantId, learnerId);
    for (const detail of affected) {
      await this.evaluateProgram(tenantId, learnerId, detail, completed);
    }
  }

  private async evaluateProgram(
    tenantId: string,
    learnerId: string,
    detail: ProgramDetail,
    completed: ReadonlySet<string>,
  ): Promise<void> {
    const programId = detail.program.id;
    // LATCH (INV-6): once a credential exists, never re-evaluate — no grants, no re-issue.
    const existing = await this.credentials.findByLearnerProgram(tenantId, programId, learnerId);
    if (existing) return;

    // Only act for an actively-enrolled learner.
    const enrolled = await this.enrollments.findByLearnerProgram(tenantId, programId, learnerId);
    if (!enrolled || enrolled.status !== 'active') return;

    // Grant any member that just unlocked (FR-007 — gated members excluded).
    await this.grantUnlocked(tenantId, learnerId, detail, completed);

    // Issue the credential iff every REQUIRED member is complete (GATE, INV-1).
    if (!isProgramComplete(detail.program.requiredCourseIds, completed)) return;

    const result = await this.credentials.create({
      id: this.ids.uuid(),
      tenantId,
      programId,
      learnerId,
      serial: randomBytes(12).toString('hex'),
      issuedAt: this.clock.now(),
    });
    if (result.created) {
      await this.audit.record({
        action: 'program-credential.issued',
        tenantId,
        actorId: learnerId,
        resource: 'program-credential',
        resourceId: result.credential.id,
        metadata: { programId, learnerId },
        occurredAt: this.clock.now(),
      });
    }
  }

  // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

  private async grantUnlocked(
    tenantId: string,
    learnerId: string,
    detail: ProgramDetail,
    completedSet?: ReadonlySet<string>,
  ): Promise<void> {
    const completed =
      completedSet ?? (await this.completion.completedCourseIds(tenantId, learnerId));
    const unlocked = unlockedMemberCourseIds(
      detail.program.snapshot().members,
      detail.prerequisites,
      completed,
    );
    for (const courseId of unlocked) {
      await this.grant.grant(tenantId, learnerId, courseId);
    }
  }

  private assertCanAuthor(
    actor: Principal,
    ref: { tenantId: string; ownerId?: string | null },
  ): void {
    if (!this.policy.canManageResource(actor, ref)) throw new ProgramForbiddenError();
  }

  private async loadOwned(actor: Principal, programId: string): Promise<Program> {
    const program = await this.repo.findById(actor.tenantId, programId);
    if (!program) throw new ProgramNotFoundError();
    this.assertCanAuthor(actor, { tenantId: program.tenantId, ownerId: program.ownerId });
    return program;
  }

  private async loadDetailOwned(actor: Principal, programId: string): Promise<ProgramDetail> {
    const detail = await this.repo.findDetail(actor.tenantId, programId);
    if (!detail) throw new ProgramNotFoundError();
    this.assertCanAuthor(actor, {
      tenantId: detail.program.tenantId,
      ownerId: detail.program.ownerId,
    });
    return detail;
  }

  private async viewDetail(tenantId: string, programId: string): Promise<ProgramView> {
    const detail = await this.repo.findDetail(tenantId, programId);
    if (!detail) throw new ProgramNotFoundError();
    return view(detail.program.snapshot());
  }
}
