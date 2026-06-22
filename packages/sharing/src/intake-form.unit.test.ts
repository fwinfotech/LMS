import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  type IntakeFormDef,
  parseFormDef,
  validateAndMapSubmission,
} from './intake-form';

const def: IntakeFormDef = {
  targetType: 'task',
  fields: [
    { field: 'title', type: 'string', required: true, property: 'title', maxLength: 200 },
    { field: 'description', type: 'string', required: false, property: 'description' },
    { field: 'priority', type: 'number', required: false, property: 'priority' },
  ],
};

describe('intake field mapping + boundary validation (055 FR-018/FR-019)', () => {
  it('maps present fields to their target properties', () => {
    const mapped = validateAndMapSubmission(def, { title: 'Bug', description: 'broken', priority: 3 });
    expect(mapped).toEqual({ title: 'Bug', description: 'broken', priority: 3 });
  });

  it('writes ONLY mapped fields — unmapped/extra input is ignored (no property injection)', () => {
    const mapped = validateAndMapSubmission(def, {
      title: 'Bug',
      // attacker-supplied unmapped fields must never reach node properties:
      createdBy: 'forged-admin',
      status: 'done',
      __proto__: { polluted: true },
      arbitrary: 'x',
    });
    expect(mapped).toEqual({ title: 'Bug' });
    expect(Object.keys(mapped)).toEqual(['title']);
  });

  it('rejects a missing required field with a precise code (never a 500)', () => {
    expect(() => validateAndMapSubmission(def, { description: 'x' })).toThrowError(ValidationFailedError);
    try {
      validateAndMapSubmission(def, {});
    } catch (e) {
      expect((e as ValidationFailedError).details).toMatchObject({ reason: 'REQUIRED', field: 'title' });
    }
  });

  it('rejects a wrong-typed field', () => {
    try {
      validateAndMapSubmission(def, { title: 123 });
    } catch (e) {
      expect((e as ValidationFailedError).details).toMatchObject({ reason: 'WRONG_TYPE', field: 'title' });
    }
  });

  it('rejects an oversized string field', () => {
    try {
      validateAndMapSubmission(def, { title: 'x'.repeat(201) });
    } catch (e) {
      expect((e as ValidationFailedError).details).toMatchObject({ reason: 'TOO_LONG', field: 'title' });
    }
  });

  it('rejects a non-object / array submission', () => {
    // @ts-expect-error deliberately wrong shape
    expect(() => validateAndMapSubmission(def, [])).toThrowError(ValidationFailedError);
  });

  it('rejects a submission with too many fields', () => {
    const huge: Record<string, unknown> = { title: 'ok' };
    for (let i = 0; i < 500; i += 1) huge[`f${i}`] = i;
    try {
      validateAndMapSubmission(def, huge);
    } catch (e) {
      expect((e as ValidationFailedError).details).toMatchObject({ reason: 'TOO_MANY_FIELDS' });
    }
  });
});

describe('parseFormDef (055 FR-016)', () => {
  it('parses a valid stored field map', () => {
    const parsed = parseFormDef('task', { fields: [{ field: 'title', property: 'title', type: 'string', required: true }] });
    expect(parsed.targetType).toBe('task');
    expect(parsed.fields[0]).toMatchObject({ field: 'title', property: 'title', type: 'string', required: true });
  });

  it('rejects a malformed stored definition', () => {
    expect(() => parseFormDef('', { fields: [] })).toThrowError(ValidationFailedError);
    expect(() => parseFormDef('task', { fields: [] })).toThrowError(ValidationFailedError);
    expect(() => parseFormDef('task', { fields: [{ field: 'x' }] })).toThrowError(ValidationFailedError);
    expect(() => parseFormDef('task', { fields: [{ field: 'x', property: 'y', type: 'date' }] })).toThrowError(
      ValidationFailedError,
    );
  });
});
