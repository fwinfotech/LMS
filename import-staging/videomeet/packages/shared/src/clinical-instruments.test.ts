/**
 * Feature 035 — the PURE clinical scorer + the frozen ICD-10 validator (SC-1, FR-001,
 * FR-007). Asserts PHQ-9 sums + bands correctly, GAD-7 too, that scoring is server-side
 * deterministic + PII-free, and that the ICD-10 validator gates exactly the frozen subset.
 */
import { describe, expect, it } from 'vitest';
import {
  CLINICAL_INSTRUMENTS,
  InstrumentScoringError,
  scoreInstrument,
  type InstrumentAnswers,
} from './clinical-instruments.js';
import { CLINICAL_ICD10_CODE_LIST, validateIcd10 } from './clinical-icd10.js';

function allItemsAt(instrumentId: 'PHQ-9' | 'GAD-7', value: number): InstrumentAnswers {
  const answers: Record<string, number> = {};
  for (const item of CLINICAL_INSTRUMENTS[instrumentId].items) {
    answers[item.id] = value;
  }
  return answers;
}

describe('Feature 035 — scoreInstrument (PHQ-9)', () => {
  it('SC-1: PHQ-9 all-3s sums to 27 and bands SEVERE', () => {
    const score = scoreInstrument('PHQ-9', allItemsAt('PHQ-9', 3));
    expect(score.totalScore).toBe(27);
    expect(score.severityBand).toBe('SEVERE');
    expect(score.instrumentId).toBe('PHQ-9');
  });

  it('PHQ-9 all-0s sums to 0 and bands NONE_MINIMAL', () => {
    const score = scoreInstrument('PHQ-9', allItemsAt('PHQ-9', 0));
    expect(score.totalScore).toBe(0);
    expect(score.severityBand).toBe('NONE_MINIMAL');
  });

  it('PHQ-9 mid score bands MODERATE (10-14)', () => {
    // 9 items, set the first 4 to 3 and the 5th to 1 → 13.
    const answers = allItemsAt('PHQ-9', 0);
    answers['phq9_1'] = 3;
    answers['phq9_2'] = 3;
    answers['phq9_3'] = 3;
    answers['phq9_4'] = 3;
    answers['phq9_5'] = 1;
    const score = scoreInstrument('PHQ-9', answers);
    expect(score.totalScore).toBe(13);
    expect(score.severityBand).toBe('MODERATE');
  });

  it('is deterministic + PII-free (only numbers + a band label)', () => {
    const a = scoreInstrument('PHQ-9', allItemsAt('PHQ-9', 2));
    const b = scoreInstrument('PHQ-9', allItemsAt('PHQ-9', 2));
    expect(a).toEqual(b);
    const haystack = JSON.stringify(a);
    // No free-text leaks (the item prompts are NOT in the output).
    expect(haystack).not.toMatch(/depressed|hopeless|interest/i);
  });
});

describe('Feature 035 — scoreInstrument (GAD-7)', () => {
  it('GAD-7 all-3s sums to 21 and bands SEVERE', () => {
    const score = scoreInstrument('GAD-7', allItemsAt('GAD-7', 3));
    expect(score.totalScore).toBe(21);
    expect(score.severityBand).toBe('SEVERE');
  });

  it('GAD-7 all-1s sums to 7 and bands MILD', () => {
    const score = scoreInstrument('GAD-7', allItemsAt('GAD-7', 1));
    expect(score.totalScore).toBe(7);
    expect(score.severityBand).toBe('MILD');
  });
});

describe('Feature 035 — scoreInstrument rejects invalid answers', () => {
  it('rejects an unknown instrument', () => {
    expect(() => scoreInstrument('BDI-II', allItemsAt('PHQ-9', 1))).toThrow(
      InstrumentScoringError,
    );
  });

  it('rejects a missing item', () => {
    const answers = allItemsAt('PHQ-9', 1);
    delete answers['phq9_9'];
    expect(() => scoreInstrument('PHQ-9', answers)).toThrow(/missing item/i);
  });

  it('rejects an unknown item', () => {
    const answers = allItemsAt('PHQ-9', 1);
    answers['phq9_99'] = 2;
    expect(() => scoreInstrument('PHQ-9', answers)).toThrow(/unknown item/i);
  });

  it('rejects an out-of-range value', () => {
    const answers = allItemsAt('PHQ-9', 1);
    answers['phq9_1'] = 5;
    expect(() => scoreInstrument('PHQ-9', answers)).toThrow(/out of range/i);
  });
});

describe('Feature 035 — validateIcd10 (frozen catalog, FR-007)', () => {
  it('accepts a curated F-chapter code', () => {
    expect(validateIcd10('F32.1')).toBe(true);
    expect(validateIcd10('F41.1')).toBe(true);
    expect(validateIcd10('F43.10')).toBe(true);
  });

  it('rejects a code outside the curated subset', () => {
    expect(validateIcd10('A00.0')).toBe(false); // cholera — not in the tele-therapy subset
    expect(validateIcd10('F99')).toBe(false);
    expect(validateIcd10('not-a-code')).toBe(false);
  });

  it('every catalog code validates true (self-consistency)', () => {
    for (const code of CLINICAL_ICD10_CODE_LIST) {
      expect(validateIcd10(code)).toBe(true);
    }
  });
});
