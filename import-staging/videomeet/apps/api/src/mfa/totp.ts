import * as OTPAuth from 'otpauth';

/**
 * T072 — TOTP per RFC 6238 via `otpauth` (pure JS, research R4):
 * 6 digits, 30 s period, SHA-1 (authenticator-app compatibility),
 * validation window ±1 step (spec clock-drift edge case).
 */
export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_ALGORITHM = 'SHA1';
export const TOTP_WINDOW = 1;
export const TOTP_ISSUER = 'VideoMeet';

export function generateTotpSecret(): string {
  return new OTPAuth.Secret({ size: 20 }).base32;
}

function buildTotp(secretBase32: string, label: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: TOTP_ISSUER,
    label,
    algorithm: TOTP_ALGORITHM,
    digits: TOTP_DIGITS,
    period: TOTP_PERIOD_SECONDS,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
}

export function buildOtpauthUri(secretBase32: string, email: string): string {
  return buildTotp(secretBase32, email).toString();
}

/** Validates a TOTP code within ±TOTP_WINDOW time steps. */
export function validateTotpCode(
  secretBase32: string,
  code: string,
  timestamp?: number,
): boolean {
  const totp = buildTotp(secretBase32, 'account');
  const delta = totp.validate({
    token: code,
    window: TOTP_WINDOW,
    ...(timestamp !== undefined ? { timestamp } : {}),
  });
  return delta !== null;
}

/** Test helper: the code for an arbitrary time step. */
export function generateTotpCode(
  secretBase32: string,
  timestamp?: number,
): string {
  const totp = buildTotp(secretBase32, 'account');
  return timestamp !== undefined
    ? totp.generate({ timestamp })
    : totp.generate();
}
