import { HttpStatus, Injectable } from '@nestjs/common';
import {
  instrumentAnswerSchema,
  type InstrumentScore,
  InstrumentScoringError,
  scoreInstrument,
} from '@repo/conferencing-domain';

import { AppException } from '../common/app.exception.js';

/**
 * Feature 035 — the SCREENING scoring service (FR-001/FR-002). Validates the answer payload
 * at the boundary with the shared Zod schema (int 0..3 per item), then scores it with the
 * PURE shared {@link scoreInstrument} against the FROZEN instrument catalog. Scoring is
 * SERVER-SIDE ONLY — the client never sends a score. The result is PII-FREE (totalScore +
 * severityBand + per-item scores), persisted on the SCREENING version's structuredScore and
 * audited. Any invalidity (a non-int/out-of-range value, an unknown instrument, a missing or
 * unknown item) maps to a 422 CLINICAL_INSTRUMENT_INVALID — never a silent partial score.
 */
@Injectable()
export class ClinicalScoringService {
  /**
   * Validate + score a SCREENING administration. Throws 422 CLINICAL_INSTRUMENT_INVALID on
   * any answer-shape or catalog invalidity. The returned {@link InstrumentScore} is PII-free.
   */
  score(instrumentId: string, answers: unknown): InstrumentScore {
    const parsed = instrumentAnswerSchema.safeParse(answers);
    if (!parsed.success) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CLINICAL_INSTRUMENT_INVALID',
        'The screening answers are not valid integers in the [0,3] range',
        { details: { issues: parsed.error.issues.map((i) => i.message) } },
      );
    }
    try {
      return scoreInstrument(instrumentId, parsed.data);
    } catch (error: unknown) {
      if (error instanceof InstrumentScoringError) {
        throw new AppException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CLINICAL_INSTRUMENT_INVALID',
          error.message,
          { details: { code: error.code } },
        );
      }
      throw error;
    }
  }
}
