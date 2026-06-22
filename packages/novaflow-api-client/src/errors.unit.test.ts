import { describe, expect, it } from 'vitest';

import { ApiError, apiErrorFromEnvelope, isApiError, networkError } from './errors';

describe('ApiError mapping', () => {
  it('maps a known error envelope to a typed ApiError', () => {
    const err = apiErrorFromEnvelope(403, { error: { code: 'FORBIDDEN', message: 'nope' } });
    expect(isApiError(err)).toBe(true);
    expect(err.code).toBe('FORBIDDEN');
    expect(err.status).toBe(403);
    expect(err.message).toBe('nope');
  });

  it('falls back to INTERNAL for an unknown code', () => {
    const err = apiErrorFromEnvelope(500, { error: { code: 'WAT', message: 'boom' } });
    expect(err.code).toBe('INTERNAL');
  });

  it('exposes parser line/column via position', () => {
    const err = apiErrorFromEnvelope(422, {
      error: { code: 'PARSE_ERROR', message: 'bad', details: { line: 1, column: 8 } },
    });
    expect(err.position).toEqual({ line: 1, column: 8 });
  });

  it('position is null without line/column', () => {
    expect(apiErrorFromEnvelope(404, { error: { code: 'NOT_FOUND', message: 'x' } }).position).toBeNull();
  });

  it('networkError has code NETWORK_ERROR and status 0', () => {
    const err = networkError('offline');
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('NETWORK_ERROR');
    expect(err.status).toBe(0);
  });
});
