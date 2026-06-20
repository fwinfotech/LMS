import { z } from 'zod';

/**
 * Feature 035 — the FROZEN clinical-instrument catalog (PHQ-9 + GAD-7) and a PURE
 * server-side scoring function. This is PRODUCT LAW, not tenant data (the rbac.ts
 * shared-table precedent): the API scores answers server-side ONLY (FR-001) and the
 * frontends import the same item definitions to render the questionnaire (never to
 * score). The instrument definitions + Likert options + severity bands are immutable;
 * a new instrument is ADDED, never edited.
 *
 * PII-FREE OUTPUT: {@link scoreInstrument} returns ONLY a totalScore + a severityBand +
 * per-item scores — NEVER any free-text, name, or identifying field (the structuredScore
 * persisted on a SCREENING ClinicalNoteVersion). The raw answers are the patient's clinical
 * data and live encrypted-at-rest in the body blob; only the derived score is stored in
 * Postgres + audited.
 */

/** The clinical instruments this catalog scores (FROZEN; additive — never reorder/remove). */
export const CLINICAL_INSTRUMENT_IDS = ['PHQ-9', 'GAD-7'] as const;
export type ClinicalInstrumentId = (typeof CLINICAL_INSTRUMENT_IDS)[number];

/**
 * The shared 4-point Likert frequency scale used by both PHQ-9 and GAD-7 ("over the
 * last 2 weeks, how often have you been bothered by…"). The labels are i18n keys at the
 * call site; here we carry the canonical English label + the integer value scored.
 */
export interface LikertOption {
  /** The integer value contributed to the total when this option is selected (0..3). */
  readonly value: number;
  /** The canonical English label (frontends map to an i18n key by `value`). */
  readonly label: string;
}

export const LIKERT_FREQUENCY_OPTIONS: readonly LikertOption[] = [
  { value: 0, label: 'Not at all' },
  { value: 1, label: 'Several days' },
  { value: 2, label: 'More than half the days' },
  { value: 3, label: 'Nearly every day' },
] as const;

/** The minimum/maximum value any single item may score (the Likert frequency range). */
export const INSTRUMENT_ITEM_MIN = 0;
export const INSTRUMENT_ITEM_MAX = 3;

/** One scored item of an instrument. `id` is stable (the answer-payload key). */
export interface InstrumentItem {
  /** The stable item id (e.g. 'phq9_1') — the answer-payload key (FROZEN). */
  readonly id: string;
  /** The canonical English prompt (frontends map to an i18n key by `id`). */
  readonly prompt: string;
}

/** A severity band: an inclusive score range maps to a PII-free band label. */
export interface SeverityBand {
  /** The PII-free band label (e.g. 'NONE_MINIMAL', 'MODERATE', 'SEVERE'). */
  readonly band: string;
  /** Inclusive lower bound of the total score. */
  readonly minScore: number;
  /** Inclusive upper bound of the total score. */
  readonly maxScore: number;
}

/** A frozen instrument definition: its items + its severity-band cutoffs. */
export interface ClinicalInstrument {
  readonly id: ClinicalInstrumentId;
  /** The canonical English instrument title. */
  readonly title: string;
  /** The shared Likert options every item uses. */
  readonly options: readonly LikertOption[];
  /** The ordered scored items (FROZEN). */
  readonly items: readonly InstrumentItem[];
  /** The severity bands, lowest-to-highest, COVERING the full possible score range. */
  readonly severityBands: readonly SeverityBand[];
}

// --- PHQ-9 (Patient Health Questionnaire — depression) -----------------------
// 9 items, each 0..3 → total 0..27. Standard cutoffs: 0-4 none/minimal, 5-9 mild,
// 10-14 moderate, 15-19 moderately severe, 20-27 severe.
const PHQ9: ClinicalInstrument = {
  id: 'PHQ-9',
  title: 'Patient Health Questionnaire (PHQ-9)',
  options: LIKERT_FREQUENCY_OPTIONS,
  items: [
    { id: 'phq9_1', prompt: 'Little interest or pleasure in doing things' },
    { id: 'phq9_2', prompt: 'Feeling down, depressed, or hopeless' },
    { id: 'phq9_3', prompt: 'Trouble falling or staying asleep, or sleeping too much' },
    { id: 'phq9_4', prompt: 'Feeling tired or having little energy' },
    { id: 'phq9_5', prompt: 'Poor appetite or overeating' },
    {
      id: 'phq9_6',
      prompt: 'Feeling bad about yourself, or that you are a failure or have let yourself or your family down',
    },
    {
      id: 'phq9_7',
      prompt: 'Trouble concentrating on things, such as reading the newspaper or watching television',
    },
    {
      id: 'phq9_8',
      prompt: 'Moving or speaking so slowly that other people could have noticed; or being fidgety or restless',
    },
    {
      id: 'phq9_9',
      prompt: 'Thoughts that you would be better off dead, or of hurting yourself in some way',
    },
  ],
  severityBands: [
    { band: 'NONE_MINIMAL', minScore: 0, maxScore: 4 },
    { band: 'MILD', minScore: 5, maxScore: 9 },
    { band: 'MODERATE', minScore: 10, maxScore: 14 },
    { band: 'MODERATELY_SEVERE', minScore: 15, maxScore: 19 },
    { band: 'SEVERE', minScore: 20, maxScore: 27 },
  ],
};

// --- GAD-7 (Generalized Anxiety Disorder — anxiety) --------------------------
// 7 items, each 0..3 → total 0..21. Standard cutoffs: 0-4 minimal, 5-9 mild,
// 10-14 moderate, 15-21 severe.
const GAD7: ClinicalInstrument = {
  id: 'GAD-7',
  title: 'Generalized Anxiety Disorder (GAD-7)',
  options: LIKERT_FREQUENCY_OPTIONS,
  items: [
    { id: 'gad7_1', prompt: 'Feeling nervous, anxious, or on edge' },
    { id: 'gad7_2', prompt: 'Not being able to stop or control worrying' },
    { id: 'gad7_3', prompt: 'Worrying too much about different things' },
    { id: 'gad7_4', prompt: 'Trouble relaxing' },
    { id: 'gad7_5', prompt: 'Being so restless that it is hard to sit still' },
    { id: 'gad7_6', prompt: 'Becoming easily annoyed or irritable' },
    { id: 'gad7_7', prompt: 'Feeling afraid, as if something awful might happen' },
  ],
  severityBands: [
    { band: 'NONE_MINIMAL', minScore: 0, maxScore: 4 },
    { band: 'MILD', minScore: 5, maxScore: 9 },
    { band: 'MODERATE', minScore: 10, maxScore: 14 },
    { band: 'SEVERE', minScore: 15, maxScore: 21 },
  ],
};

/** The frozen instrument registry keyed by id. */
export const CLINICAL_INSTRUMENTS: Readonly<
  Record<ClinicalInstrumentId, ClinicalInstrument>
> = {
  'PHQ-9': PHQ9,
  'GAD-7': GAD7,
} as const;

/** True when `id` is a known frozen instrument id. */
export function isClinicalInstrumentId(id: string): id is ClinicalInstrumentId {
  return (CLINICAL_INSTRUMENT_IDS as readonly string[]).includes(id);
}

/** Look up a frozen instrument; null when the id is not in the catalog. */
export function clinicalInstrumentFor(
  id: string,
): ClinicalInstrument | null {
  return isClinicalInstrumentId(id) ? CLINICAL_INSTRUMENTS[id] : null;
}

/**
 * The boundary-validation Zod schema for a SCREENING answer payload (FR-002): a
 * record of `{ [itemId]: integer 0..3 }`. The exact item set is checked by
 * {@link scoreInstrument} against the frozen catalog (this schema only enforces the
 * value SHAPE — int in range). Built loosely (a passthrough record) so a single schema
 * serves both instruments; the per-instrument item completeness is the scorer's job.
 */
export const instrumentAnswerSchema = z.record(
  z.string(),
  z
    .number()
    .int()
    .min(INSTRUMENT_ITEM_MIN)
    .max(INSTRUMENT_ITEM_MAX),
);

export type InstrumentAnswers = z.infer<typeof instrumentAnswerSchema>;

/** The PII-FREE structured result of scoring an instrument (persisted + audited). */
export interface InstrumentScore {
  readonly instrumentId: ClinicalInstrumentId;
  /** The summed total over all items. */
  readonly totalScore: number;
  /** The PII-free severity band the total falls in. */
  readonly severityBand: string;
  /** The per-item scores, keyed by item id (PII-free — values only). */
  readonly itemScores: Readonly<Record<string, number>>;
}

/** Thrown by {@link scoreInstrument} when answers are invalid against the frozen catalog. */
export class InstrumentScoringError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'UNKNOWN_INSTRUMENT'
      | 'MISSING_ITEM'
      | 'UNKNOWN_ITEM'
      | 'OUT_OF_RANGE',
  ) {
    super(message);
    this.name = 'InstrumentScoringError';
  }
}

/**
 * PURE server-side scoring (FR-001/SC-1). Validates `answers` against the frozen
 * instrument: every item must be present exactly once, no unknown items, each value an
 * integer in [0,3]. Sums to a totalScore, maps to a severityBand, and returns the
 * per-item scores. The output is PII-FREE by construction (only numbers + a band label).
 *
 * Deterministic + side-effect-free: the same (id, answers) always yields the same score.
 * Throws {@link InstrumentScoringError} on any invalidity (the caller maps it to a 422).
 */
export function scoreInstrument(
  id: string,
  answers: InstrumentAnswers,
): InstrumentScore {
  const instrument = clinicalInstrumentFor(id);
  if (instrument === null) {
    throw new InstrumentScoringError(
      `Unknown clinical instrument: ${id}`,
      'UNKNOWN_INSTRUMENT',
    );
  }

  const expectedIds = new Set(instrument.items.map((item) => item.id));
  // No unknown items.
  for (const key of Object.keys(answers)) {
    if (!expectedIds.has(key)) {
      throw new InstrumentScoringError(
        `Unknown item for ${instrument.id}: ${key}`,
        'UNKNOWN_ITEM',
      );
    }
  }

  const itemScores: Record<string, number> = {};
  let totalScore = 0;
  for (const item of instrument.items) {
    const value = answers[item.id];
    if (value === undefined) {
      throw new InstrumentScoringError(
        `Missing item for ${instrument.id}: ${item.id}`,
        'MISSING_ITEM',
      );
    }
    if (
      !Number.isInteger(value) ||
      value < INSTRUMENT_ITEM_MIN ||
      value > INSTRUMENT_ITEM_MAX
    ) {
      throw new InstrumentScoringError(
        `Item ${item.id} out of range [${INSTRUMENT_ITEM_MIN}, ${INSTRUMENT_ITEM_MAX}]: ${value}`,
        'OUT_OF_RANGE',
      );
    }
    itemScores[item.id] = value;
    totalScore += value;
  }

  const band = instrument.severityBands.find(
    (b) => totalScore >= b.minScore && totalScore <= b.maxScore,
  );
  // The bands cover the full possible range; this is a frozen-catalog invariant.
  const severityBand = band?.band ?? 'NONE_MINIMAL';

  return {
    instrumentId: instrument.id,
    totalScore,
    severityBand,
    itemScores,
  };
}
