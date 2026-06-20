import { describe, expect, it } from 'vitest';

import {
  availableSeats,
  isExhausted,
  isExpired,
  isInScope,
  isPerLearnerCapReached,
} from './coupon-eligibility';

const NOW = new Date('2026-06-20T00:00:00.000Z');

describe('041 coupon eligibility predicates (FR-002/003)', () => {
  describe('isExpired', () => {
    it('an absent expiry never expires', () => {
      expect(isExpired({ expiresAt: null }, NOW)).toBe(false);
    });
    it('a future expiry is not expired; a past expiry is', () => {
      expect(isExpired({ expiresAt: new Date('2026-07-01') }, NOW)).toBe(false);
      expect(isExpired({ expiresAt: new Date('2026-06-19') }, NOW)).toBe(true);
    });
    it('expiry exactly at now is expired (<=)', () => {
      expect(isExpired({ expiresAt: NOW }, NOW)).toBe(true);
    });
  });

  describe('isExhausted', () => {
    it('an absent total cap is unlimited', () => {
      expect(isExhausted({ maxRedemptions: null, redeemedCount: 999 })).toBe(false);
    });
    it('reaching the cap is exhausted', () => {
      expect(isExhausted({ maxRedemptions: 5, redeemedCount: 4 })).toBe(false);
      expect(isExhausted({ maxRedemptions: 5, redeemedCount: 5 })).toBe(true);
    });
  });

  describe('isPerLearnerCapReached', () => {
    it('an absent per-learner cap is unlimited', () => {
      expect(isPerLearnerCapReached({ maxPerLearner: null }, 50)).toBe(false);
    });
    it('reaching the per-learner cap blocks the learner', () => {
      expect(isPerLearnerCapReached({ maxPerLearner: 1 }, 0)).toBe(false);
      expect(isPerLearnerCapReached({ maxPerLearner: 1 }, 1)).toBe(true);
    });
  });

  describe('isInScope', () => {
    const courseId = 'c1';
    it("scope 'any' always matches", () => {
      expect(isInScope({ scope: 'any', courseId: null, categoryId: null }, courseId, 'cat')).toBe(
        true,
      );
    });
    it("scope 'course' matches only its course", () => {
      expect(isInScope({ scope: 'course', courseId: 'c1', categoryId: null }, 'c1', null)).toBe(
        true,
      );
      expect(isInScope({ scope: 'course', courseId: 'c1', categoryId: null }, 'c2', null)).toBe(
        false,
      );
    });
    it("scope 'category' matches only the purchase course's category", () => {
      expect(
        isInScope({ scope: 'category', courseId: null, categoryId: 'math' }, courseId, 'math'),
      ).toBe(true);
      expect(
        isInScope({ scope: 'category', courseId: null, categoryId: 'math' }, courseId, 'art'),
      ).toBe(false);
      // a course with no category never matches a category-scoped coupon
      expect(
        isInScope({ scope: 'category', courseId: null, categoryId: 'math' }, courseId, null),
      ).toBe(false);
    });
  });

  describe('availableSeats', () => {
    it('= total − assigned, never negative, reconciles with total', () => {
      expect(availableSeats({ totalSeats: 10, assignedSeats: 3 })).toBe(7);
      expect(availableSeats({ totalSeats: 10, assignedSeats: 10 })).toBe(0);
      // defensive: never negative even if the counter were somehow ahead
      expect(availableSeats({ totalSeats: 10, assignedSeats: 12 })).toBe(0);
    });
  });
});
