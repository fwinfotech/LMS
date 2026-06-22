/** API response envelope (Art. IX): every response is `{ data, meta }` or `{ error, meta }`. */
export type Meta = Record<string, unknown>;

export interface DataEnvelope<T> {
  data: T;
  meta: Meta;
}

export interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ErrorEnvelope {
  error: ErrorBody;
  meta: Meta;
}

export function envelope<T>(data: T, meta: Meta = {}): DataEnvelope<T> {
  return { data, meta };
}

export function errorEnvelope(
  code: string,
  message: string,
  details?: Record<string, unknown>,
  meta: Meta = {},
): ErrorEnvelope {
  const error: ErrorBody = details ? { code, message, details } : { code, message };
  return { error, meta };
}
