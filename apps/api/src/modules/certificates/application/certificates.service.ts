import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ForbiddenError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { ProgressService } from '../../progress/application/progress.service';
import type { CourseCompletionPort } from '../../progress/domain/course-completion';
import { COURSE_COMPLETION_PORT } from '../../progress/progress.tokens';
import {
  Certificate,
  CertificateNotEarnedError,
  CertificateNotFoundError,
  type CertificateSnapshot,
} from '../domain/certificate';
import {
  CERTIFICATE_REPOSITORY,
  type CertificateRepository,
} from '../infrastructure/prisma-certificate.repository';

const view = (s: CertificateSnapshot) => ({
  id: s.id,
  courseId: s.courseId,
  learnerId: s.learnerId,
  serial: s.serial,
  status: s.status,
  issuedAt: s.issuedAt.toISOString(),
});

/** Certificates (Art. II — GATE). Issued only on completion; verifiable; revocable. */
@Injectable()
export class CertificatesService {
  constructor(
    @Inject(CERTIFICATE_REPOSITORY) private readonly repo: CertificateRepository,
    private readonly progress: ProgressService,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(COURSE_COMPLETION_PORT) private readonly completion: CourseCompletionPort,
  ) {}

  async issue(actor: Principal, courseId: string, learnerId?: string) {
    const learner = learnerId ?? actor.accountId;
    if (learner !== actor.accountId && !this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Not allowed to issue certificates for others');
    }
    // 034: issuance is driven by CourseCompleted but still verifies the durable completion fact — the
    // latch is the authoritative "completed" answer (FR-006). `computeFor` is retained as defense in
    // depth so a learner who reached 100% but is not yet latched (e.g. pre-034 history) can still earn
    // their certificate. The GATE invariant (no cert before completion, Art. II) holds: both checks are
    // false before completion.
    const latched = await this.completion.isCompleted(actor.tenantId, learner, courseId);
    const p = await this.progress.computeFor(actor.tenantId, learner, courseId);
    const earned = latched || (p.total > 0 && p.percentage >= 100);
    if (!earned) throw new CertificateNotEarnedError(); // GATE invariant

    const existing = await this.repo.findByLearnerCourse(actor.tenantId, courseId, learner);
    if (existing) return view(existing.snapshot());

    const certificate = Certificate.issue({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      courseId,
      learnerId: learner,
      serial: randomBytes(12).toString('hex'), // non-enumerable public code
      occurredAt: this.clock.now(),
    });
    try {
      await this.repo.create(certificate);
    } catch {
      const winner = await this.repo.findByLearnerCourse(actor.tenantId, courseId, learner);
      if (winner) return view(winner.snapshot());
      throw new CertificateNotEarnedError();
    }
    await this.audit.record({
      action: 'certificate.issued',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'certificate',
      resourceId: certificate.snapshot().id,
      metadata: { courseId, learnerId: learner },
      occurredAt: this.clock.now(),
    });
    return view(certificate.snapshot());
  }

  async revoke(actor: Principal, id: string, reason: string | null) {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Not allowed to revoke certificates');
    }
    const certificate = await this.repo.findById(actor.tenantId, id);
    if (!certificate) throw new CertificateNotFoundError();
    certificate.revoke(reason, this.clock.now());
    await this.repo.save(certificate);
    await this.audit.record({
      action: 'certificate.revoked',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'certificate',
      resourceId: id,
      occurredAt: this.clock.now(),
    });
    return view(certificate.snapshot());
  }

  async listMine(actor: Principal) {
    return (await this.repo.listByLearner(actor.tenantId, actor.accountId)).map(view);
  }

  /** Public verification (no auth). Minimal, non-PII payload; unknown serial → not valid. */
  async verify(serial: string) {
    const c = await this.repo.findBySerial(serial);
    if (!c) return { valid: false as const };
    return {
      valid: c.status === 'issued',
      status: c.status,
      courseId: c.courseId,
      issuedAt: c.issuedAt.toISOString(),
    };
  }
}
