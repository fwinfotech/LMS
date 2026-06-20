import { describe, expect, it } from 'vitest';

import { RubricIncompleteError, RubricLevelMismatchError } from './errors';
import type { RubricData } from './rubric';
import { assertCompleteSelections, scoreRubric } from './score-rubric';

const rubric: RubricData = {
  id: 'r1',
  tenantId: 't',
  authorId: 'a',
  name: 'Essay',
  criteria: [
    {
      id: 'c1',
      position: 0,
      label: 'Clarity',
      weight: 2,
      levels: [
        { id: 'c1l0', position: 0, label: 'Excellent', points: 4 },
        { id: 'c1l1', position: 1, label: 'Adequate', points: 2 },
        { id: 'c1l2', position: 2, label: 'Poor', points: 0 },
      ],
    },
    {
      id: 'c2',
      position: 1,
      label: 'Depth',
      weight: 1,
      levels: [
        { id: 'c2l0', position: 0, label: 'Excellent', points: 6 },
        { id: 'c2l1', position: 1, label: 'Poor', points: 0 },
      ],
    },
  ],
};

describe('044 scoreRubric — weighted level sum (FR-014)', () => {
  it('computes weighted score and max', () => {
    const r = scoreRubric(rubric, [
      { criterionId: 'c1', levelId: 'c1l1' }, // 2 pts × weight 2 = 4
      { criterionId: 'c2', levelId: 'c2l0' }, // 6 pts × weight 1 = 6
    ]);
    expect(r.score).toBe(10);
    // max = (max level of c1 = 4)×2 + (max level of c2 = 6)×1 = 8 + 6 = 14
    expect(r.maxScore).toBe(14);
  });

  it('an unselected criterion contributes 0 to score but still to max', () => {
    const r = scoreRubric(rubric, [{ criterionId: 'c1', levelId: 'c1l0' }]); // 4×2 = 8
    expect(r.score).toBe(8);
    expect(r.maxScore).toBe(14);
  });

  it('default equal weight (weight 1) sums level points directly', () => {
    const eq: RubricData = {
      ...rubric,
      criteria: rubric.criteria.map((c) => ({ ...c, weight: 1 })),
    };
    const r = scoreRubric(eq, [
      { criterionId: 'c1', levelId: 'c1l0' }, // 4
      { criterionId: 'c2', levelId: 'c2l0' }, // 6
    ]);
    expect(r.score).toBe(10);
    expect(r.maxScore).toBe(10);
  });

  it('is deterministic on re-compute (idempotent re-grade)', () => {
    const sel = [
      { criterionId: 'c1', levelId: 'c1l1' },
      { criterionId: 'c2', levelId: 'c2l1' },
    ];
    expect(scoreRubric(rubric, sel)).toEqual(scoreRubric(rubric, sel));
  });
});

describe('044 assertCompleteSelections (FR-013 / INV-6)', () => {
  it('passes when every criterion has exactly one valid level', () => {
    expect(() =>
      assertCompleteSelections(rubric, [
        { criterionId: 'c1', levelId: 'c1l0' },
        { criterionId: 'c2', levelId: 'c2l0' },
      ]),
    ).not.toThrow();
  });

  it('throws RubricIncompleteError when a criterion is missing', () => {
    expect(() =>
      assertCompleteSelections(rubric, [{ criterionId: 'c1', levelId: 'c1l0' }]),
    ).toThrow(RubricIncompleteError);
  });

  it('throws RubricIncompleteError on a duplicate criterion', () => {
    expect(() =>
      assertCompleteSelections(rubric, [
        { criterionId: 'c1', levelId: 'c1l0' },
        { criterionId: 'c1', levelId: 'c1l1' },
        { criterionId: 'c2', levelId: 'c2l0' },
      ]),
    ).toThrow(RubricIncompleteError);
  });

  it('throws RubricLevelMismatchError when a level is not in its criterion', () => {
    expect(() =>
      assertCompleteSelections(rubric, [
        { criterionId: 'c1', levelId: 'c2l0' }, // level belongs to c2
        { criterionId: 'c2', levelId: 'c2l0' },
      ]),
    ).toThrow(RubricLevelMismatchError);
  });
});
