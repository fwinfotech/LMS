import { randomUUID } from 'node:crypto';

import type { AuditRecord, AuditRecordPort, Clock } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { GradebookForbiddenError, LearnerNotInCourseError } from '../domain/errors';
import type {
  CohortSummary,
  GradebookGrid,
  GradebookReadPort,
  LearnerDrilldown,
  ResolvedCourse,
  RosterEntry,
} from '../domain/read-models';
import { GradebookService } from './gradebook.service';

const TENANT = randomUUID();
const OWNER = randomUUID(); // the instructor who owns the course
const COURSE = randomUUID();
const NOW = new Date('2026-06-20T12:00:00.000Z');

const sampleGrid = (): GradebookGrid => ({
  courseId: COURSE,
  assessments: [
    { assessmentId: 'a1', title: 'Quiz 1', maxPoints: 10 },
    { assessmentId: 'a2', title: 'Quiz 2', maxPoints: 20 },
  ],
  rows: [
    {
      learnerId: 'L1',
      name: 'Asha Rao',
      email: 'asha@example.org',
      status: 'active',
      progressPercentage: 60,
      cells: [
        { assessmentId: 'a1', status: 'graded', score: 8, maxScore: 10 },
        { assessmentId: 'a2', status: 'submitted', score: null, maxScore: null },
      ],
      overall: { earned: 8, outOf: 10, percentage: 80, provisional: true },
    },
  ],
});

class FakeReadPort implements GradebookReadPort {
  resolveCourse = vi.fn(
    async (): Promise<ResolvedCourse | null> => ({ courseId: COURSE, ownerId: OWNER }),
  );
  roster = vi.fn(async (): Promise<RosterEntry[]> => []);
  grid = vi.fn(async (): Promise<GradebookGrid> => sampleGrid());
  cohort = vi.fn(
    async (): Promise<CohortSummary> => ({
      enrolled: 1,
      completed: 0,
      averageProgress: 60,
      distribution: { '0': 0, '1-25': 0, '26-50': 0, '51-75': 1, '76-99': 0, '100': 0 },
      notStarted: 0,
      stalled: 0,
    }),
  );
  learnerDrilldown = vi.fn(async (): Promise<LearnerDrilldown | null> => null);
}

const clock: Clock = { now: () => NOW };

let reads: FakeReadPort;
let audit: AuditRecordPort & { record: ReturnType<typeof vi.fn> };
let svc: GradebookService;

const instructor: Principal = { accountId: OWNER, tenantId: TENANT, role: 'instructor' };
const otherInstructor: Principal = {
  accountId: randomUUID(),
  tenantId: TENANT,
  role: 'instructor',
};
const orgAdmin: Principal = { accountId: randomUUID(), tenantId: TENANT, role: 'org_admin' };
const learner: Principal = { accountId: randomUUID(), tenantId: TENANT, role: 'learner' };

beforeEach(() => {
  reads = new FakeReadPort();
  audit = { record: vi.fn(async () => {}) };
  svc = new GradebookService(reads, audit, clock, new PolicyService(), 14);
});

describe('GradebookService authz (046, Art. V — INV-2/INV-3)', () => {
  it('refuses a learner (403) before any read', async () => {
    await expect(svc.roster(learner, COURSE, { includeWithdrawn: false })).rejects.toBeInstanceOf(
      GradebookForbiddenError,
    );
    expect(reads.resolveCourse).not.toHaveBeenCalled();
  });

  it('refuses a non-owning instructor (403)', async () => {
    await expect(
      svc.grid(otherInstructor, COURSE, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
    expect(reads.grid).not.toHaveBeenCalled();
  });

  it('allows the owning instructor', async () => {
    await expect(svc.grid(instructor, COURSE, { includeWithdrawn: false })).resolves.toBeDefined();
    expect(reads.grid).toHaveBeenCalledOnce();
  });

  it('allows an org-admin on any in-tenant course (ownership skipped)', async () => {
    reads.resolveCourse.mockResolvedValueOnce({ courseId: COURSE, ownerId: randomUUID() });
    await expect(svc.cohort(orgAdmin, COURSE)).resolves.toBeDefined();
  });

  it('treats a cross-tenant / unknown course as 403 (resolveCourse null), never 404', async () => {
    reads.resolveCourse.mockResolvedValueOnce(null);
    await expect(
      svc.roster(instructor, COURSE, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
  });

  it('threads includeWithdrawn through to the read port', async () => {
    await svc.roster(instructor, COURSE, { includeWithdrawn: true });
    expect(reads.roster).toHaveBeenCalledWith(TENANT, COURSE, { includeWithdrawn: true });
  });

  it('maps learner-not-in-course to 404', async () => {
    reads.learnerDrilldown.mockResolvedValueOnce(null);
    await expect(svc.learnerDrilldown(instructor, COURSE, 'L9')).rejects.toBeInstanceOf(
      LearnerNotInCourseError,
    );
  });

  it('clamps the configured stalled window when calling cohort', async () => {
    const wild = new GradebookService(reads, audit, clock, new PolicyService(), 9999);
    await wild.cohort(instructor, COURSE);
    expect(reads.cohort).toHaveBeenCalledWith(TENANT, COURSE, 365); // clamped to [1,365]
  });
});

describe('GradebookService.exportCsv (046, FR-009/FR-015 — INV-9)', () => {
  it('emits a CSV whose header + rows match the grid, name+email only', async () => {
    const csv = await svc.exportCsv(instructor, COURSE, { includeWithdrawn: false });
    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'learnerId,name,email,status,progressPercentage,Quiz 1,Quiz 2,overallEarned,overallOutOf,overallPercentage,provisional',
    );
    expect(lines).toHaveLength(2); // header + 1 learner row
    // graded cell rendered as score/max; submitted cell carries its status; overall + provisional present
    expect(lines[1]).toBe('L1,Asha Rao,asha@example.org,active,60,8/10,submitted,8,10,80,true');
    // no phone/address/other profile field leaked
    expect(csv).not.toMatch(/phone|address|date_of_birth/i);
  });

  it('writes exactly one append-only gradebook.exported audit record with exporter/course/time', async () => {
    await svc.exportCsv(instructor, COURSE, { includeWithdrawn: false });
    expect(audit.record).toHaveBeenCalledOnce();
    const rec = audit.record.mock.calls[0]![0] as AuditRecord;
    expect(rec.action).toBe('gradebook.exported');
    expect(rec.actorId).toBe(OWNER);
    expect(rec.tenantId).toBe(TENANT);
    expect(rec.resourceId).toBe(COURSE);
    expect(rec.occurredAt).toEqual(NOW);
    expect(rec.metadata).toMatchObject({ courseId: COURSE, rowCount: 1, includeWithdrawn: false });
  });

  it('does not write an audit record when authorization fails', async () => {
    await expect(
      svc.exportCsv(learner, COURSE, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
    expect(audit.record).not.toHaveBeenCalled();
  });
});
