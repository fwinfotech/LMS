import { describe, expect, it } from 'vitest';

import {
  ConflictError,
  type DomainError,
  ForbiddenError,
  isDomainError,
  NotFoundError,
  ParseError,
  RateLimitedError,
  UnauthorizedError,
  ValidationFailedError,
} from './errors';

describe('domain error taxonomy', () => {
  it('maps each error to a stable code + http status', () => {
    const cases: Array<[DomainError, string, number]> = [
      [new ValidationFailedError('x'), 'VALIDATION_FAILED', 422],
      [new UnauthorizedError('x'), 'UNAUTHORIZED', 401],
      [new ForbiddenError('x'), 'FORBIDDEN', 403],
      [new NotFoundError('x'), 'NOT_FOUND', 404],
      [new ConflictError('x'), 'CONFLICT', 409],
      [new RateLimitedError('x'), 'RATE_LIMITED', 429],
    ];
    for (const [err, code, status] of cases) {
      expect(err.code).toBe(code);
      expect(err.httpStatus).toBe(status);
      expect(isDomainError(err)).toBe(true);
      expect(err.name).toBe(err.constructor.name);
    }
  });

  it('ParseError carries precise line/column', () => {
    const err = new ParseError('unexpected token', 3, 12);
    expect(err.line).toBe(3);
    expect(err.column).toBe(12);
    expect(err.details).toEqual({ line: 3, column: 12 });
    expect(err.httpStatus).toBe(422);
  });

  it('isDomainError is false for plain errors', () => {
    expect(isDomainError(new Error('plain'))).toBe(false);
  });
});
