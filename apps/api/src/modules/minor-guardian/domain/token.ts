import { createHash, randomBytes } from 'node:crypto';

/** Mirrors 008's verification-challenge token scheme: a random base64url token, stored as a sha256 hash. */
export const generateChallengeToken = (): string => randomBytes(32).toString('base64url');

export const hashChallengeToken = (raw: string): string =>
  createHash('sha256').update(raw).digest('hex');
