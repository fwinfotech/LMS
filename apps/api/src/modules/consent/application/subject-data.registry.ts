import { Injectable } from '@nestjs/common';

import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';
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

  /**
   * Erasers in fan-out order with the identity-anchor store (`user_profile`, where `AccountPiiAdapter`
   * pseudonymizes the account email) run LAST (037). Erasers that resolve a subject by their cleartext
   * email — e.g. the `invitation` eraser, since `Invitation` has no subject FK — therefore run while the
   * account email is still the original, so the cleartext is matched and scrubbed before the anchor is
   * rewritten. Order among non-anchor erasers is preserved; only the anchor is deferred to the end.
   */
  erasersList(): readonly SubjectDataEraser[] {
    const anchor: SubjectDataEraser[] = [];
    const rest: SubjectDataEraser[] = [];
    for (const e of this.erasers) {
      if (e.storeKey() === 'user_profile') anchor.push(e);
      else rest.push(e);
    }
    return [...rest, ...anchor];
  }

  /** The store keys of every registered provider — the completeness gate's export coverage (037). */
  registeredProviderKeys(): readonly StoreKey[] {
    return this.providers.map((p) => p.storeKey());
  }

  /** The store keys of every registered eraser — the completeness gate's erasure coverage (037). */
  registeredEraserKeys(): readonly StoreKey[] {
    return this.erasers.map((e) => e.storeKey());
  }
}
