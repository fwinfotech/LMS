import { randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import * as QRCode from 'qrcode';

import { AppConfigService } from '../../../config/app-config.service';
import type { TotpPort } from '../domain/ports';
import { TotpSecret } from '../domain/totp-secret';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * TOTP adapter (040 FR-008/009). Secret generation produces a 160-bit base32 seed; the otpauth URI is
 * rendered to an SVG QR via `qrcode` for one-time display at enrollment. VERIFICATION delegates to the
 * pure, unit-tested domain `TotpSecret` (RFC 6238) with the configured step + skew window — the
 * security-critical check stays deterministic and clock-injectable rather than depending on a library's
 * internal wall-clock. The seed itself is sealed at rest by the SecretBoxPort (never handled in cleartext
 * outside enrollment/verification).
 */
@Injectable()
export class TotpAdapter implements TotpPort {
  private readonly stepSeconds: number;
  private readonly skew: number;

  constructor(config: AppConfigService) {
    this.stepSeconds = config.totpStepSeconds;
    this.skew = config.totpSkew;
  }

  generateSecret(): string {
    return base32Encode(randomBytes(20));
  }

  otpauthUri(secret: string, accountLabel: string, issuer: string): string {
    const label = encodeURIComponent(`${issuer}:${accountLabel}`);
    const params = new URLSearchParams({
      secret,
      issuer,
      algorithm: 'SHA1',
      digits: '6',
      period: String(this.stepSeconds),
    });
    return `otpauth://totp/${label}?${params.toString()}`;
  }

  async qrSvg(otpauthUri: string): Promise<string> {
    return QRCode.toString(otpauthUri, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
  }

  verify(secret: string, code: string, now: Date): boolean {
    return TotpSecret.fromBase32(secret, this.stepSeconds).verify(code, now, this.skew);
  }
}

/** RFC 4648 base32 encoder (no padding) for the TOTP seed. */
const base32Encode = (buf: Buffer): string => {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(value >>> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
};
