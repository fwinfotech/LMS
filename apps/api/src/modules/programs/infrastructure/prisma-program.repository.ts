import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type { ProgramDetail, ProgramPrerequisiteRow, ProgramRepositoryPort } from '../domain/ports';
import { Program, type ProgramLifecycleState, type ProgramSnapshot } from '../domain/program';

const db = () => getClient('primary');

interface ProgramRow {
  id: string;
  tenantId: string;
  ownerId: string;
  title: string;
  description: string;
  lifecycleState: string;
  publishedAt: Date | null;
}

const rehydrate = (
  row: ProgramRow,
  members: { courseId: string; position: number; required: boolean }[],
): Program =>
  Program.rehydrate({
    id: row.id,
    tenantId: row.tenantId,
    ownerId: row.ownerId,
    title: row.title,
    description: row.description,
    lifecycleState: row.lifecycleState as ProgramLifecycleState,
    publishedAt: row.publishedAt,
    members: [...members].sort((a, b) => a.position - b.position),
  });

/**
 * 051 — Prisma repository for the Program aggregate + members/prerequisites/competencies. All reads are
 * tenant-scoped (Art. IV). The `save` write appends pending aggregate events (e.g. ProgramPublished) to
 * the 003 outbox in the same `$transaction` (Art. VII/XIV).
 */
@Injectable()
export class PrismaProgramRepository implements ProgramRepositoryPort {
  async create(program: Program): Promise<void> {
    const s = program.snapshot();
    await db().$transaction(async (tx) => {
      await tx.program.create({ data: this.rowOf(s) });
      await this.flushEvents(tx, program);
    });
  }

  async save(program: Program): Promise<void> {
    const s = program.snapshot();
    await db().$transaction(async (tx) => {
      await tx.program.updateMany({
        where: { id: s.id, tenantId: s.tenantId, deletedAt: null },
        data: {
          title: s.title,
          description: s.description,
          lifecycleState: s.lifecycleState,
          publishedAt: s.publishedAt,
        },
      });
      await this.flushEvents(tx, program);
    });
  }

  async findById(tenantId: string, id: string): Promise<Program | null> {
    const row = await db().program.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!row) return null;
    const members = await db().programMember.findMany({
      where: { tenantId, programId: id },
      select: { courseId: true, position: true, required: true },
    });
    return rehydrate(row, members);
  }

  async findDetail(tenantId: string, id: string): Promise<ProgramDetail | null> {
    const row = await db().program.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!row) return null;
    const [members, prereqRows, compRows, compCourses] = await Promise.all([
      db().programMember.findMany({
        where: { tenantId, programId: id },
        select: { courseId: true, position: true, required: true },
      }),
      db().programPrerequisite.findMany({
        where: { tenantId, programId: id },
        select: { courseId: true, requiresCourseId: true },
      }),
      db().programCompetency.findMany({
        where: { tenantId, programId: id },
        select: { id: true, name: true },
      }),
      db().programCompetencyCourse.findMany({ where: { tenantId } }),
    ]);
    const program = rehydrate(row, members);
    const byCompetency = new Map<string, string[]>();
    for (const cc of compCourses) {
      const list = byCompetency.get(cc.competencyId) ?? [];
      list.push(cc.courseId);
      byCompetency.set(cc.competencyId, list);
    }
    return {
      program,
      prerequisites: prereqRows,
      competencies: compRows.map((c) => ({
        id: c.id,
        name: c.name,
        courseIds: byCompetency.get(c.id) ?? [],
      })),
    };
  }

  async replaceMembers(
    tenantId: string,
    programId: string,
    members: readonly { courseId: string; position: number; required: boolean }[],
  ): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.programMember.deleteMany({ where: { tenantId, programId } });
      for (const m of members) {
        await tx.programMember.create({
          data: {
            tenantId,
            programId,
            courseId: m.courseId,
            position: m.position,
            required: m.required,
          },
        });
      }
    });
  }

  async replacePrerequisites(
    tenantId: string,
    programId: string,
    edges: readonly ProgramPrerequisiteRow[],
  ): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.programPrerequisite.deleteMany({ where: { tenantId, programId } });
      for (const e of edges) {
        await tx.programPrerequisite.create({
          data: { tenantId, programId, courseId: e.courseId, requiresCourseId: e.requiresCourseId },
        });
      }
    });
  }

  async replaceCompetencies(
    tenantId: string,
    programId: string,
    competencies: readonly { name: string; courseIds: string[] }[],
  ): Promise<void> {
    await db().$transaction(async (tx) => {
      const existing = await tx.programCompetency.findMany({
        where: { tenantId, programId },
        select: { id: true },
      });
      const ids = existing.map((e) => e.id);
      if (ids.length > 0) {
        await tx.programCompetencyCourse.deleteMany({
          where: { tenantId, competencyId: { in: ids } },
        });
        await tx.programCompetency.deleteMany({ where: { tenantId, programId } });
      }
      for (const c of competencies) {
        const created = await tx.programCompetency.create({
          data: { tenantId, programId, name: c.name },
          select: { id: true },
        });
        for (const courseId of c.courseIds) {
          await tx.programCompetencyCourse.create({
            data: { tenantId, competencyId: created.id, courseId },
          });
        }
      }
    });
  }

  async findProgramsContainingCourse(tenantId: string, courseId: string): Promise<ProgramDetail[]> {
    const members = await db().programMember.findMany({
      where: { tenantId, courseId },
      select: { programId: true },
    });
    const programIds = [...new Set(members.map((m) => m.programId))];
    const details: ProgramDetail[] = [];
    for (const programId of programIds) {
      const detail = await this.findDetail(tenantId, programId);
      if (detail) details.push(detail);
    }
    return details;
  }

  private rowOf(s: ProgramSnapshot) {
    return {
      id: s.id,
      tenantId: s.tenantId,
      ownerId: s.ownerId,
      title: s.title,
      description: s.description,
      lifecycleState: s.lifecycleState,
      publishedAt: s.publishedAt,
    };
  }

  private async flushEvents(
    tx: Parameters<Parameters<ReturnType<typeof getClient>['$transaction']>[0]>[0],
    program: Program,
  ): Promise<void> {
    const s = program.snapshot();
    for (const ev of program.pullEvents()) {
      await appendToOutbox(tx, ev, {
        aggregateType: 'Program',
        aggregateId: s.id,
        tenantId: s.tenantId,
      });
    }
  }
}
