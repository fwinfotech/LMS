import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type { ProgramCredentialRepositoryPort, ProgramCredentialSnapshot } from '../domain/ports';

const db = () => getClient('primary');

const toSnapshot = (r: {
  id: string;
  tenantId: string;
  programId: string;
  learnerId: string;
  serial: string;
  issuedAt: Date;
}): ProgramCredentialSnapshot => ({ ...r });

/**
 * 051 — Prisma repo for the spanning program credential (mirrors 020). `create` inserts the credential
 * AND appends `ProgramCompleted` to the 003 outbox in ONE `$transaction`, on first issue only. A P2002
 * conflict on `(tenant, program, learner)` is swallowed and resolved by re-reading the winner — no
 * duplicate row, no second event (INV-2). The credential row is permanent: never updated or deleted
 * (latch, FR-018), so there is no `save`.
 */
@Injectable()
export class PrismaProgramCredentialRepository implements ProgramCredentialRepositoryPort {
  async findByLearnerProgram(
    tenantId: string,
    programId: string,
    learnerId: string,
  ): Promise<ProgramCredentialSnapshot | null> {
    const r = await db().programCredential.findFirst({
      where: { tenantId, programId, learnerId },
    });
    return r ? toSnapshot(r) : null;
  }

  async findBySerial(serial: string): Promise<ProgramCredentialSnapshot | null> {
    const r = await db().programCredential.findUnique({ where: { serial } });
    return r ? toSnapshot(r) : null;
  }

  async listByLearner(tenantId: string, learnerId: string): Promise<ProgramCredentialSnapshot[]> {
    const rows = await db().programCredential.findMany({
      where: { tenantId, learnerId },
      orderBy: { issuedAt: 'desc' },
    });
    return rows.map(toSnapshot);
  }

  async create(input: {
    id: string;
    tenantId: string;
    programId: string;
    learnerId: string;
    serial: string;
    issuedAt: Date;
  }): Promise<{ credential: ProgramCredentialSnapshot; created: boolean }> {
    try {
      const credential = await db().$transaction(async (tx) => {
        const r = await tx.programCredential.create({
          data: {
            id: input.id,
            tenantId: input.tenantId,
            programId: input.programId,
            learnerId: input.learnerId,
            serial: input.serial,
            issuedAt: input.issuedAt,
          },
        });
        await appendToOutbox(
          tx,
          {
            name: 'ProgramCompleted',
            occurredAt: input.issuedAt,
            tenantId: input.tenantId,
            payload: {
              programId: input.programId,
              learnerId: input.learnerId,
              credentialId: input.id,
              completedAt: input.issuedAt.toISOString(),
            },
          },
          {
            aggregateType: 'ProgramCredential',
            aggregateId: input.id,
            tenantId: input.tenantId,
          },
        );
        return toSnapshot(r);
      });
      return { credential, created: true };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const winner = await this.findByLearnerProgram(
          input.tenantId,
          input.programId,
          input.learnerId,
        );
        if (winner) return { credential: winner, created: false };
      }
      throw e;
    }
  }
}
