import { Injectable } from '@nestjs/common';

import { ConsentService } from '../../consent/application/consent.service';
import { GuardianConsentResolver } from '../../minor-guardian/application/guardian-consent.resolver';
import type { RecordingConsentPort } from '../domain/ports';

/** The consent purpose recordings are gated on (registered in the 009 catalogue). */
export const LIVE_RECORDING_PURPOSE = 'live_recording';

/**
 * 043 — recording-consent resolution (Art. VI, fail-closed; INV-6 headline). A participant has the
 * required recording consent only when:
 *  - they are an ADULT with a live `live_recording` grant in the 009 ledger, OR
 *  - they are a MINOR whose guardian granted `live_recording` at the required assurance (036 resolver).
 *
 * The 036 `GuardianConsentResolver` returns the minor-aware decision:
 *   `not_a_minor`              → fall through to the adult `isGranted` path,
 *   `allowed`                  → minor with valid guardian consent → permitted,
 *   `guardian_consent_missing` → minor without consent / age unknown → REFUSED (protective default),
 *   `banned`                   → refused unconditionally.
 * Age-unknown fails closed (the resolver returns `guardian_consent_missing`), so a real minor who never
 * recorded a DOB can never self-consent — a recording is never made of or accessible to them.
 */
@Injectable()
export class RecordingConsentAdapter implements RecordingConsentPort {
  constructor(
    private readonly consent: ConsentService,
    private readonly guardian: GuardianConsentResolver,
  ) {}

  async hasRecordingConsent(tenantId: string, participantId: string): Promise<boolean> {
    const decision = await this.guardian.resolve(tenantId, participantId, LIVE_RECORDING_PURPOSE);
    switch (decision) {
      case 'allowed':
        return true;
      case 'banned':
      case 'guardian_consent_missing':
        return false; // fail closed for minors / unknown age
      case 'not_a_minor':
        // Adult: the 009 ledger decides; absent grant is false (fail-closed default).
        return this.consent.isGranted(tenantId, participantId, LIVE_RECORDING_PURPOSE);
    }
  }
}
