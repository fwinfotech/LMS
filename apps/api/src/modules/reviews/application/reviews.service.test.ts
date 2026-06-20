import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import {
  ResponseAlreadyExistsError,
  ReviewIneligibleError,
  ReviewModerationForbiddenError,
  ReviewStateConflictError,
} from '../domain/errors';
import type {
  CourseOwnerLookupPort,
  EligibilityPort,
  OrgReviewSettingsPort,
  RatingReadPort,
  ResponseRecord,
  ReviewRecord,
  ReviewRepository,
  UpsertReviewInput,
  UpsertReviewResult,
} from '../domain/ports';
import { ReviewsService } from './reviews.service';

const NOW = new Date('2026-06-20T10:00:00.000Z');
const clock = { now: () => NOW };
let counter = 0;
const ids = { uuid: () => `id-${++counter}` };

const tenantId = 't-1';
const courseId = 'c-1';
const ownerId = 'instructor-1';

const learner = (): Principal => ({ accountId: 'l-1', tenantId, role: 'learner' });
const owner = (): Principal => ({ accountId: ownerId, tenantId, role: 'instructor' });

const baseReview = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
  id: 'r-1',
  tenantId,
  courseId,
  learnerId: 'l-1',
  stars: 5,
  comment: 'great',
  state: 'visible',
  editedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
  ...over,
});

const makeRepo = (over: Partial<ReviewRepository> = {}): ReviewRepository => ({
  upsert: vi.fn(
    async (i: UpsertReviewInput): Promise<UpsertReviewResult> => ({
      review: baseReview({ id: i.id, stars: i.stars, comment: i.comment }),
      created: true,
    }),
  ),
  findById: vi.fn(async () => null),
  findOwn: vi.fn(async () => null),
  softDelete: vi.fn(async () => {}),
  setState: vi.fn(async () => {}),
  list: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
  createReport: vi.fn(async () => {}),
  createResponse: vi.fn(
    async (): Promise<ResponseRecord> => ({
      id: 'resp-1',
      tenantId,
      reviewId: 'r-1',
      responderId: ownerId,
      body: 'thanks',
      createdAt: NOW,
    }),
  ),
  ...over,
});

const eligible: EligibilityPort = { check: async () => ({ eligible: true, reason: null }) };
const ratings: RatingReadPort = { tally: async () => ({ byStar: { 5: 6 } }) };
const settings: OrgReviewSettingsPort = {
  requiresCompletion: async () => false,
  minForAverage: async () => 5,
};
const owners: CourseOwnerLookupPort = { ownerOf: async () => ownerId };
const auditCalls: AuditRecord[] = [];
const audit: AuditRecordPort = {
  record: async (r) => {
    auditCalls.push(r);
  },
};

const make = (over: { repo?: ReviewRepository; eligibility?: EligibilityPort } = {}) =>
  new ReviewsService(
    over.repo ?? makeRepo(),
    ratings,
    over.eligibility ?? eligible,
    settings,
    owners,
    new PolicyService(),
    ids,
    clock,
    audit,
  );

beforeEach(() => {
  auditCalls.length = 0;
  counter = 0;
});

describe('ReviewsService', () => {
  it('refuses an ineligible learner with the specific reason (SC-004)', async () => {
    const svc = make({
      eligibility: { check: async () => ({ eligible: false, reason: 'not_enrolled' }) },
    });
    await expect(svc.submitReview(learner(), courseId, { stars: 4 })).rejects.toBeInstanceOf(
      ReviewIneligibleError,
    );
  });

  it('upserts a review when eligible', async () => {
    const repo = makeRepo();
    const svc = make({ repo });
    const res = await svc.submitReview(learner(), courseId, { stars: 5, comment: 'great' });
    expect(res.created).toBe(true);
    expect(res.view.stars).toBe(5);
    expect(repo.upsert).toHaveBeenCalledOnce();
  });

  it('getRating suppresses the average below the org minimum (INV-5)', async () => {
    const lowRatings: RatingReadPort = { tally: async () => ({ byStar: { 5: 3 } }) };
    const s = new ReviewsService(
      makeRepo(),
      lowRatings,
      eligible,
      settings,
      owners,
      new PolicyService(),
      ids,
      clock,
      audit,
    );
    const agg = await s.getRating(tenantId, courseId);
    expect(agg.count).toBe(3);
    expect(agg.average).toBeNull();
  });

  it('hide writes an audit record and refuses a no-op restore with 409', async () => {
    const repo = makeRepo({ findById: vi.fn(async () => baseReview({ state: 'visible' })) });
    const svc = make({ repo });
    await svc.hideReview(owner(), 'r-1');
    expect(auditCalls.some((a) => a.action === 'review.hidden')).toBe(true);

    // restore an already-visible review -> conflict
    const repo2 = makeRepo({ findById: vi.fn(async () => baseReview({ state: 'visible' })) });
    const svc2 = make({ repo: repo2 });
    await expect(svc2.restoreReview(owner(), 'r-1')).rejects.toBeInstanceOf(
      ReviewStateConflictError,
    );
  });

  it('refuses a learner posing as the instructor when responding (SC-007)', async () => {
    const repo = makeRepo({ findById: vi.fn(async () => baseReview()) });
    const svc = make({ repo });
    await expect(svc.respondToReview(learner(), 'r-1', 'hi')).rejects.toBeInstanceOf(
      ReviewModerationForbiddenError,
    );
  });

  it('surfaces a second response as a conflict (INV-3)', async () => {
    const repo = makeRepo({
      findById: vi.fn(async () => baseReview()),
      createResponse: vi.fn(async () => {
        throw new ResponseAlreadyExistsError();
      }),
    });
    const svc = make({ repo });
    await expect(svc.respondToReview(owner(), 'r-1', 'hi')).rejects.toBeInstanceOf(
      ResponseAlreadyExistsError,
    );
  });
});
