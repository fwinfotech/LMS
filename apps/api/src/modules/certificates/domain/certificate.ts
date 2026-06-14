import {
  AggregateRoot,
  type DomainEvent,
  ForbiddenError,
  NotFoundError,
} from '@repo/shared-kernel';

export type CertificateStatus = 'issued' | 'revoked';

export interface CertificateSnapshot {
  id: string;
  tenantId: string;
  courseId: string;
  learnerId: string;
  serial: string;
  status: CertificateStatus;
  issuedAt: Date;
  revokedAt: Date | null;
  revokeReason: string | null;
}

/** A certificate may never be issued before the course is completed (Art. II — GATE invariant). */
export class CertificateNotEarnedError extends ForbiddenError {
  constructor() {
    super('Certificate cannot be issued — the course is not yet complete');
  }
}
export class CertificateNotFoundError extends NotFoundError {
  constructor() {
    super('Certificate not found');
  }
}

export class Certificate extends AggregateRoot<string> {
  private constructor(private s: CertificateSnapshot) {
    super(s.id);
  }

  static issue(input: {
    id: string;
    tenantId: string;
    courseId: string;
    learnerId: string;
    serial: string;
    occurredAt: Date;
  }): Certificate {
    const c = new Certificate({
      id: input.id,
      tenantId: input.tenantId,
      courseId: input.courseId,
      learnerId: input.learnerId,
      serial: input.serial,
      status: 'issued',
      issuedAt: input.occurredAt,
      revokedAt: null,
      revokeReason: null,
    });
    c.addEvent(c.event('CertificateIssued', input.occurredAt));
    return c;
  }

  static rehydrate(s: CertificateSnapshot): Certificate {
    return new Certificate(s);
  }

  get status(): CertificateStatus {
    return this.s.status;
  }

  revoke(reason: string | null, now: Date): void {
    if (this.s.status === 'revoked') return;
    this.s.status = 'revoked';
    this.s.revokedAt = now;
    this.s.revokeReason = reason;
    this.addEvent(this.event('CertificateRevoked', now));
  }

  snapshot(): CertificateSnapshot {
    return { ...this.s };
  }

  private event(name: string, occurredAt: Date): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { certificateId: this.id, courseId: this.s.courseId, learnerId: this.s.learnerId },
    };
  }
}
