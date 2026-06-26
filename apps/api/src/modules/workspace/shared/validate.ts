import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * Lightweight request-shape assertions for the ported NovaFlow controllers (Task 6 cutover parity).
 *
 * The Fastify sync-server validated every route body/query against a JSON Schema; an `err.validation`
 * became a 422 VALIDATION_FAILED (see apps/novaflow-sync-server/src/errors.ts). The NestJS controllers take
 * plain `@Body()`/`@Query()` shapes (no DTO class), so those bounds were not enforced — input Fastify
 * rejected was silently accepted. These helpers restore that boundary, throwing the SAME typed
 * ValidationFailedError (→ 422) the WorkspaceExceptionFilter renders. `opt*` helpers no-op on `undefined`
 * (the field is optional); use a presence check for required fields.
 */

/** Assert an optional integer is within [min, max] when present. Returns the value (or undefined). */
export function optInt(value: number | undefined, field: string, opts: { min?: number; max?: number } = {}): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new ValidationFailedError(`${field} must be an integer`, { field });
  }
  if (opts.min !== undefined && value < opts.min) throw new ValidationFailedError(`${field} must be >= ${opts.min}`, { field, min: opts.min });
  if (opts.max !== undefined && value > opts.max) throw new ValidationFailedError(`${field} must be <= ${opts.max}`, { field, max: opts.max });
  return value;
}

/** Assert an optional number is >= min when present (JSON Schema `type: number, minimum`). */
export function optNumberMin(value: number | undefined, field: string, min: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || Number.isNaN(value)) throw new ValidationFailedError(`${field} must be a number`, { field });
  if (value < min) throw new ValidationFailedError(`${field} must be >= ${min}`, { field, min });
  return value;
}

/** Assert an optional string's length is within [minLength, maxLength] when present. */
export function optStringLength(value: string | undefined, field: string, opts: { minLength?: number; maxLength?: number } = {}): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new ValidationFailedError(`${field} must be a string`, { field });
  if (opts.minLength !== undefined && value.length < opts.minLength) {
    throw new ValidationFailedError(`${field} must be at least ${opts.minLength} character(s)`, { field, minLength: opts.minLength });
  }
  if (opts.maxLength !== undefined && value.length > opts.maxLength) {
    throw new ValidationFailedError(`${field} must be at most ${opts.maxLength} character(s)`, { field, maxLength: opts.maxLength });
  }
  return value;
}

/** Assert a required string is present and within [minLength, maxLength]. */
export function reqStringLength(value: unknown, field: string, opts: { minLength?: number; maxLength?: number } = {}): string {
  if (typeof value !== 'string' || value.length === 0) throw new ValidationFailedError(`${field} is required`, { field });
  return optStringLength(value, field, opts) as string;
}

/** Assert an optional value is one of `allowed` when present. */
export function optEnum<T extends string>(value: string | undefined, field: string, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) throw new ValidationFailedError(`${field} must be one of: ${allowed.join(', ')}`, { field, allowed });
  return value as T;
}

/** Assert a required value is one of `allowed`. */
export function reqEnum<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ValidationFailedError(`${field} must be one of: ${allowed.join(', ')}`, { field, allowed });
  }
  return value as T;
}

/**
 * Assert an optional array of strings: bounded by maxItems, each item a string of at least itemMinLength.
 * Mirrors `{ type: array, items: { type: string, minLength }, maxItems }`.
 */
export function optStringArray(value: unknown, field: string, opts: { maxItems?: number; itemMinLength?: number } = {}): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new ValidationFailedError(`${field} must be an array`, { field });
  if (opts.maxItems !== undefined && value.length > opts.maxItems) {
    throw new ValidationFailedError(`${field} must have at most ${opts.maxItems} items`, { field, maxItems: opts.maxItems });
  }
  for (const item of value) {
    if (typeof item !== 'string' || (opts.itemMinLength !== undefined && item.length < opts.itemMinLength)) {
      throw new ValidationFailedError(`${field} items must be non-empty strings`, { field });
    }
  }
  return value as string[];
}

/** Reject body keys outside `allowed` (mirrors JSON Schema `additionalProperties: false`). */
export function rejectUnknownKeys(body: Record<string, unknown> | undefined, allowed: readonly string[], scope = 'body'): void {
  if (!body) return;
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw new ValidationFailedError(`Unknown ${scope} property '${key}'`, { field: key });
  }
}
