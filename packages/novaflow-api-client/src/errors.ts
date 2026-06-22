import type { ApiErrorCode } from './types';

/**
 * Typed client error. The transport maps every `{ error: { code, message, details } }` envelope
 * (and transport-level failures) onto an ApiError, so callers never see a raw envelope or a bare
 * fetch rejection — they `catch (e) { if (e instanceof ApiError) ... }` on a stable shape.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** Parser errors carry a 1-based line/column (NovaQL never 500s — it returns PARSE_ERROR). */
  get position(): { line: number; column: number } | null {
    const d = this.details;
    if (d && typeof d['line'] === 'number' && typeof d['column'] === 'number') {
      return { line: d['line'], column: d['column'] };
    }
    return null;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

/** Default HTTP status for a code, used when the transport can't read one off the response. */
const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  VALIDATION_FAILED: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONSENT_REQUIRED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_STATE_TRANSITION: 409,
  RATE_LIMITED: 429,
  QUOTA_EXCEEDED: 429,
  PARSE_ERROR: 422,
  STORAGE_UNAVAILABLE: 503,
  // 060 monetization & ecosystem.
  ENTITLEMENT_DENIED: 403,
  LIMIT_REACHED: 403,
  SIGNATURE_INVALID: 400,
  EGRESS_DENIED: 403,
  INTERNAL: 500,
  REQUEST_ERROR: 400,
  NETWORK_ERROR: 0,
};

const KNOWN_CODES = new Set<string>(Object.keys(STATUS_BY_CODE));

function asCode(code: string): ApiErrorCode {
  return (KNOWN_CODES.has(code) ? code : 'INTERNAL') as ApiErrorCode;
}

/** Build an ApiError from a parsed `{ error }` envelope and the HTTP status. */
export function apiErrorFromEnvelope(
  status: number,
  body: { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null,
): ApiError {
  const err = body?.error;
  const code = asCode(err?.code ?? 'INTERNAL');
  const message = err?.message ?? `Request failed (${status})`;
  return new ApiError(code, message, status || STATUS_BY_CODE[code], err?.details);
}

/** Build an ApiError for a transport-level failure (no HTTP response at all). */
export function networkError(message: string): ApiError {
  return new ApiError('NETWORK_ERROR', message, 0);
}
