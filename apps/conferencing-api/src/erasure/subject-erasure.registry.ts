import { Injectable, Logger } from '@nestjs/common';

import type { SubjectEraser } from './subject-eraser.js';

/**
 * Feature 020 — the app-wide registry domain modules register their
 * {@link SubjectEraser} into at startup. Provided by the @Global ErasureModule so
 * a PII module can inject + register WITHOUT importing the engine (no dep cycle;
 * Files→Consent→Erasure stays acyclic). One eraser per domain (idempotent register).
 */
@Injectable()
export class SubjectErasureRegistry {
  private readonly logger = new Logger(SubjectErasureRegistry.name);
  private readonly erasers: SubjectEraser[] = [];

  register(eraser: SubjectEraser): void {
    if (this.erasers.some((e) => e.domain === eraser.domain)) return;
    this.erasers.push(eraser);
    this.logger.log(`registered subject eraser: ${eraser.domain}`);
  }

  list(): readonly SubjectEraser[] {
    return this.erasers;
  }
}
