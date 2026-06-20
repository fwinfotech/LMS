import { createHash, createHmac } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { RecoveryCodeHasherPort } from '../domain/ports';
import { RecoveryCodeSet } from '../domain/recovery-code-set';

/**
 * Recovery-code hashing adapter (040 FR-017, security hardening). Recovery codes are hashed with a KEYED
 * HMAC-SHA256 rather than a bare digest: the key is derived from the configured FEDERATION_SECRET_BOX_KEY
 * (the same secret protecting IdP secrets + TOTP seeds), so a leaked code store is useless without the
 * server key (a stolen DB can no longer brute-force the high-entropy codes offline against a public hash).
 * The SAME normalization is applied at persist and at challenge time via {@link RecoveryCodeSet.normalize},
 * keeping the lookup-by-hash + single-use claim in the repository intact.
 */
@Injectable()
export class RecoveryCodeHasherAdapter implements RecoveryCodeHasherPort {
  private readonly key: Buffer;

  constructor(config: AppConfigService) {
    // Derive a fixed 32-byte HMAC key from the configured secret (any-length env value accepted), with a
    // distinct label so it can never collide with the secret-box encryption key derived from the same env.
    this.key = createHash('sha256')
      .update(`recovery-code-hmac:${config.federationSecretBoxKey}`)
      .digest();
  }

  hash(code: string): string {
    return createHmac('sha256', this.key).update(RecoveryCodeSet.normalize(code)).digest('hex');
  }
}
