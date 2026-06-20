import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { mapDomainError } from '../../common/http/domain-error.mapper';
import { type Principal } from '../auth/application/policy.service';
import type { GradebookService } from './application/gradebook.service';
import { GradebookForbiddenError, LearnerNotInCourseError } from './domain/errors';
import { GradebookController } from './presentation/gradebook.controller';

const COURSE = randomUUID();
const actor: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'instructor' };

/** A minimal stub typed as the service so the thin controller's wiring is verified without DI. */
const stub = () => {
  const svc = {
    roster: vi.fn(async () => [
      {
        learnerId: 'L1',
        name: 'Asha Rao',
        email: 'asha@example.org',
        status: 'active' as const,
        enrolledAt: '2026-05-01T09:00:00.000Z',
        progressPercentage: 60,
        completed: false,
      },
    ]),
    grid: vi.fn(async () => ({ courseId: COURSE, assessments: [], rows: [] })),
    cohort: vi.fn(async () => ({
      enrolled: 1,
      completed: 0,
      averageProgress: 60,
      distribution: { '0': 0, '1-25': 0, '26-50': 0, '51-75': 1, '76-99': 0, '100': 0 },
      notStarted: 0,
      stalled: 0,
    })),
    learnerDrilldown: vi.fn(async () => {
      throw new LearnerNotInCourseError();
    }),
    exportCsv: vi.fn(async () => 'learnerId,name,email\nL1,Asha Rao,asha@example.org'),
  };
  return { svc, controller: new GradebookController(svc as unknown as GradebookService) };
};

describe('GradebookController (046 contract — Art. X/XI)', () => {
  it('roster wraps entries under { courseId, entries } and threads includeWithdrawn', async () => {
    const { svc, controller } = stub();
    const res = await controller.roster(actor, COURSE, true);
    expect(res.courseId).toBe(COURSE);
    expect(res.entries[0]).toMatchObject({ name: 'Asha Rao', status: 'active' });
    expect(svc.roster).toHaveBeenCalledWith(actor, COURSE, { includeWithdrawn: true });
  });

  it('roster defaults includeWithdrawn to false', async () => {
    const { svc, controller } = stub();
    await controller.roster(actor, COURSE);
    expect(svc.roster).toHaveBeenCalledWith(actor, COURSE, { includeWithdrawn: false });
  });

  it('grid / cohort / export delegate to the service', async () => {
    const { svc, controller } = stub();
    await controller.grid(actor, COURSE, false);
    await controller.cohort(actor, COURSE);
    const csv = await controller.export(actor, COURSE, false);
    expect(svc.grid).toHaveBeenCalledOnce();
    expect(svc.cohort).toHaveBeenCalledOnce();
    expect(csv.split('\n')[0]).toBe('learnerId,name,email');
  });

  it('a forbidden service error maps to HTTP 403 with a machine-readable code', () => {
    const mapped = mapDomainError(new GradebookForbiddenError(), 'corr-1');
    expect(mapped.status).toBe(403);
    expect(mapped.body.error.code).toBe('GRADEBOOK_FORBIDDEN');
  });

  it('a learner-not-in-course error maps to HTTP 404', () => {
    const mapped = mapDomainError(new LearnerNotInCourseError(), 'corr-2');
    expect(mapped.status).toBe(404);
    expect(mapped.body.error.code).toBe('LEARNER_NOT_IN_COURSE');
  });
});
