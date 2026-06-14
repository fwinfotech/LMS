import { Injectable } from '@nestjs/common';

import type { SubjectDataEraser, SubjectDataProvider } from '../domain/ports';

/**
 * Cross-feature registry of personal-data contributors (Art. VI). Each feature that holds PII
 * registers a provider (for export) and/or an eraser (for erasure) at module init, so export/erasure
 * fan out across every owner without 009 importing them (which would invert the dependency).
 */
@Injectable()
export class SubjectDataRegistry {
  private readonly providers: SubjectDataProvider[] = [];
  private readonly erasers: SubjectDataEraser[] = [];

  registerProvider(provider: SubjectDataProvider): void {
    this.providers.push(provider);
  }

  registerEraser(eraser: SubjectDataEraser): void {
    this.erasers.push(eraser);
  }

  providersList(): readonly SubjectDataProvider[] {
    return this.providers;
  }

  erasersList(): readonly SubjectDataEraser[] {
    return this.erasers;
  }
}
