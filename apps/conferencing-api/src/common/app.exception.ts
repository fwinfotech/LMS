import { HttpException } from '@nestjs/common';

import type { ErrorCode } from './error-codes.js';

export interface AppExceptionOptions {
  /** Machine-readable details (e.g. `{ permission: 'invitation:create' }`). */
  details?: Record<string, unknown> | undefined;
  /** Seconds for the `Retry-After` header (429 lockout — FR-003). */
  retryAfterSeconds?: number | undefined;
}

/**
 * Application exception carrying a stable error code from the contract
 * catalog. The global filter renders it as the binding error envelope.
 */
export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    options: AppExceptionOptions = {},
  ) {
    super({ code, message }, statusCode);
    this.code = code;
    this.details = options.details;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}
