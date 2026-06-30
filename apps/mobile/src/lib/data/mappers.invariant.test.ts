import { describe, expect, it } from 'vitest';

import {
  mapCatalogPage,
  mapCurriculum,
  mapEnrollments,
  mapProgramCredentials,
  mapProgramProgress,
  mapProgress,
} from './mappers';

/**
 * ENVELOPE-SAFE: the response body is untyped by the OpenAPI contract, so a malformed/empty/garbage
 * payload must never throw into a screen. Every mapper returns a safe default for hostile input.
 */
describe('mappers ENVELOPE-SAFE invariant', () => {
  const garbage: unknown[] = [
    null,
    undefined,
    0,
    'string',
    true,
    [],
    {},
    { data: null },
    { data: 'nope' },
    { data: 42 },
    { data: [null, 1, 'x'] },
    { data: { sections: 'not-an-array' } },
    { data: { sections: [null, { lessons: 'bad' }] } },
  ];

  it('mapEnrollments never throws and always returns an array', () => {
    for (const g of garbage) {
      expect(Array.isArray(mapEnrollments(g))).toBe(true);
    }
  });

  it('mapCurriculum never throws and always returns a curriculum with sections array', () => {
    for (const g of garbage) {
      const c = mapCurriculum(g);
      expect(Array.isArray(c.sections)).toBe(true);
      expect(typeof c.courseId).toBe('string');
    }
  });

  it('mapProgress never throws and always returns a clamped numeric percentage', () => {
    for (const g of garbage) {
      const p = mapProgress(g);
      expect(p.percentage).toBeGreaterThanOrEqual(0);
      expect(p.percentage).toBeLessThanOrEqual(100);
      expect(Array.isArray(p.completedLessonIds)).toBe(true);
    }
  });

  it('mapCatalogPage never throws and always returns an items array', () => {
    for (const g of garbage) {
      const page = mapCatalogPage(g);
      expect(Array.isArray(page.items)).toBe(true);
      expect(typeof page.total).toBe('number');
    }
  });

  it('mapProgramCredentials never throws and always returns an array', () => {
    for (const g of garbage) {
      expect(Array.isArray(mapProgramCredentials(g))).toBe(true);
    }
  });

  it('mapProgramProgress never throws and always returns a clamped percentage', () => {
    for (const g of garbage) {
      const p = mapProgramProgress(g);
      expect(p.percentage).toBeGreaterThanOrEqual(0);
      expect(p.percentage).toBeLessThanOrEqual(100);
      expect(Array.isArray(p.earnedCompetencyIds)).toBe(true);
    }
  });
});
