import { Injectable } from '@nestjs/common';

import { SubjectDataRegistry } from '../../consent/application/subject-data.registry';
import { checkCompleteness, type CompletenessReport } from '../domain/check-completeness';
import { PERSONAL_DATA_EXEMPTIONS, PERSONAL_DATA_STORES } from '../domain/personal-data-stores';

/**
 * Cross-checks the central manifest against the live `SubjectDataRegistry` (037, FR-002/014). Pure over
 * the injected registry — the manifest + exemptions are code constants. The same check runs as a startup
 * assertion (fail-closed) and in `test:invariants:gate`; this service exposes it to operators.
 */
@Injectable()
export class CompletenessService {
  constructor(private readonly registry: SubjectDataRegistry) {}

  check(): CompletenessReport {
    return checkCompleteness(
      PERSONAL_DATA_STORES,
      this.registry.registeredProviderKeys(),
      this.registry.registeredEraserKeys(),
      PERSONAL_DATA_EXEMPTIONS,
    );
  }
}
