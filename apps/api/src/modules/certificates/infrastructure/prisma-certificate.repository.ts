import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import {
  Certificate,
  type CertificateSnapshot,
  type CertificateStatus,
} from '../domain/certificate';

const db = () => getClient('primary');

export const CERTIFICATE_REPOSITORY = Symbol('CERTIFICATE_REPOSITORY');

export interface CertificateRepository {
  create(certificate: Certificate): Promise<void>;
  save(certificate: Certificate): Promise<void>;
  findById(tenantId: string, id: string): Promise<Certificate | null>;
  findByLearnerCourse(
    tenantId: string,
    courseId: string,
    learnerId: string,
  ): Promise<Certificate | null>;
  findBySerial(serial: string): Promise<CertificateSnapshot | null>;
  listByLearner(tenantId: string, learnerId: string): Promise<CertificateSnapshot[]>;
}

const rowOf = (s: CertificateSnapshot) => ({
  tenantId: s.tenantId,
  courseId: s.courseId,
  learnerId: s.learnerId,
  serial: s.serial,
  status: s.status,
  issuedAt: s.issuedAt,
  revokedAt: s.revokedAt,
  revokeReason: s.revokeReason,
});

const toSnapshot = (r: {
  id: string;
  tenantId: string;
  courseId: string;
  learnerId: string;
  serial: string;
  status: string;
  issuedAt: Date;
  revokedAt: Date | null;
  revokeReason: string | null;
}): CertificateSnapshot => ({ ...r, status: r.status as CertificateStatus });

@Injectable()
export class PrismaCertificateRepository implements CertificateRepository {
  async create(certificate: Certificate): Promise<void> {
    const s = certificate.snapshot();
    await db().$transaction(async (tx) => {
      await tx.certificate.create({ data: { id: s.id, ...rowOf(s) } });
      for (const ev of certificate.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Certificate',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async save(certificate: Certificate): Promise<void> {
    const s = certificate.snapshot();
    await db().$transaction(async (tx) => {
      await tx.certificate.updateMany({
        where: { id: s.id, tenantId: s.tenantId },
        data: rowOf(s),
      });
      for (const ev of certificate.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Certificate',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async findById(tenantId: string, id: string): Promise<Certificate | null> {
    const r = await db().certificate.findFirst({ where: { id, tenantId } });
    return r ? Certificate.rehydrate(toSnapshot(r)) : null;
  }

  async findByLearnerCourse(
    tenantId: string,
    courseId: string,
    learnerId: string,
  ): Promise<Certificate | null> {
    const r = await db().certificate.findFirst({ where: { tenantId, courseId, learnerId } });
    return r ? Certificate.rehydrate(toSnapshot(r)) : null;
  }

  async findBySerial(serial: string): Promise<CertificateSnapshot | null> {
    const r = await db().certificate.findUnique({ where: { serial } });
    return r ? toSnapshot(r) : null;
  }

  async listByLearner(tenantId: string, learnerId: string): Promise<CertificateSnapshot[]> {
    const rows = await db().certificate.findMany({
      where: { tenantId, learnerId },
      orderBy: { issuedAt: 'desc' },
    });
    return rows.map(toSnapshot);
  }
}
