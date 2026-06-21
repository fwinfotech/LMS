import { z } from '@repo/conferencing-domain';

/**
 * Binding error envelope (mirrors apps/web's lib/api-error). The emitted
 * OpenAPI document types success responses only, so the envelope is validated
 * here at the boundary with Zod (Article XVII) — clients branch on `code`,
 * never on `message`. 403/409 (and 429) carry stable codes the UI keys off.
 */
const errorEnvelopeSchema = z.object({
  statusCode: z.number(),
  code: z.string(),
  message: z.string().optional(),
  correlationId: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export interface ApiErrorEnvelope {
  statusCode: number;
  code: string;
  message?: string | undefined;
  correlationId?: string | undefined;
  details?: Record<string, unknown> | undefined;
}

/** Thrown by every query/mutation when the API answers non-2xx. */
export class ApiRequestError extends Error {
  readonly envelope: ApiErrorEnvelope;

  constructor(envelope: ApiErrorEnvelope) {
    super(envelope.message ?? envelope.code);
    this.name = 'ApiRequestError';
    this.envelope = envelope;
  }
}

/** Parses an openapi-fetch `error` body into the binding envelope. */
export function toApiRequestError(error: unknown, response: Response): ApiRequestError {
  const parsed = errorEnvelopeSchema.safeParse(error);
  if (parsed.success) {
    return new ApiRequestError(parsed.data);
  }
  return new ApiRequestError({
    statusCode: response.status,
    code: 'UNKNOWN',
  });
}

/** Stable machine-readable code of a failed request, or null. */
export function apiErrorCode(error: unknown): string | null {
  return error instanceof ApiRequestError ? error.envelope.code : null;
}

/** HTTP status of a failed request, or null. */
export function apiErrorStatus(error: unknown): number | null {
  return error instanceof ApiRequestError ? error.envelope.statusCode : null;
}

/** True when the failure is an authorization denial (default-deny, Article VI). */
export function isForbidden(error: unknown): boolean {
  return apiErrorStatus(error) === 403;
}

/** True when the failure is a state/idempotency conflict (Article XII). */
export function isConflict(error: unknown): boolean {
  return apiErrorStatus(error) === 409;
}

interface FetchLikeResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** Returns the success body or throws the typed envelope error. */
export function unwrap<T>(result: FetchLikeResult<T>): T {
  if (result.error !== undefined || result.data === undefined) {
    throw toApiRequestError(result.error, result.response);
  }
  return result.data;
}

/** For 204-style endpoints: throws the typed envelope error on non-2xx. */
export function unwrapVoid(result: FetchLikeResult<unknown>): void {
  if (!result.response.ok) {
    throw toApiRequestError(result.error, result.response);
  }
}
