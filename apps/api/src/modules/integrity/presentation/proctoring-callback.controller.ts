import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { UnauthorizedError, ValidationFailedError } from '@repo/shared-kernel';
import { z } from 'zod';

import { Public } from '../../auth/presentation/public.decorator';
import { IntegrityService } from '../application/integrity.service';

/**
 * Zod schema for the UNTRUSTED proctoring-vendor callback (Art. XVIII). A foreign/malformed payload is
 * rejected at the boundary before it reaches the application layer. Raw signal `type`/`detail` are free
 * strings (normalised to the closed anomaly set by `deriveAnomalies` downstream).
 */
const callbackSchema = z.object({
  tenantId: z.string().uuid(),
  submissionId: z.string().uuid(),
  assessmentId: z.string().uuid(),
  monitoringComplete: z.boolean(),
  signals: z
    .array(z.object({ type: z.string().min(1), detail: z.string().optional() }))
    .max(500)
    .default([]),
});

/**
 * Public proctoring-callback receiver (045, FR-005). NO JwtAuthGuard — a proctoring vendor authenticates
 * with a shared callback secret, not a learner JWT. The untrusted body is Zod-validated here; only a
 * well-formed, authenticated payload reaches `recordAttemptSignals`.
 */
@ApiTags('integrity')
@Public()
@Controller({ path: 'integrity/proctoring-callback', version: '1' })
export class ProctoringCallbackController {
  constructor(private readonly integrity: IntegrityService) {}

  @Post()
  @HttpCode(202)
  async receive(
    @Body() raw: unknown,
    @Headers('x-proctoring-secret') secret?: string,
  ): Promise<{ accepted: true }> {
    const expected =
      process.env.INTEGRITY_PROCTORING_CALLBACK_SECRET ?? 'dev-proctoring-callback-secret';
    if (!secret || secret !== expected) {
      throw new UnauthorizedError('Invalid proctoring callback secret');
    }
    const parsed = callbackSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationFailedError('Malformed proctoring callback payload', [
        { field: 'body', message: 'invalid' },
      ]);
    }
    const { tenantId, submissionId, assessmentId, monitoringComplete, signals } = parsed.data;
    await this.integrity.recordAttemptSignals({
      tenantId,
      submissionId,
      assessmentId,
      rawSignals: signals,
      monitoringComplete,
    });
    return { accepted: true };
  }
}
