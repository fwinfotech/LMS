import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * Public intake form definition + boundary validation + field→property mapping (055 FR-016/FR-018/
 * FR-019). Anonymous intake is the single highest-risk surface in the epic; this pure domain is the
 * boundary that guarantees a submission writes ONLY the mapped fields to ONLY the configured node type,
 * with no client-controlled property injection, and that an invalid/oversized submission is rejected
 * with a precise machine-readable error — never a 500.
 */

export type IntakeFieldType = 'string' | 'number' | 'boolean';

/** One configured input field: its type, whether it is required, and which node property it maps to. */
export interface IntakeFieldDef {
  /** The input field key the public form submits. */
  field: string;
  type: IntakeFieldType;
  required: boolean;
  /** The target node property this field's value is written to (mapped-fields-only). */
  property: string;
  /** For a string field: the max accepted length (defends against oversized payloads). */
  maxLength?: number;
}

/** The full intake form definition (the `field_map` jsonb on the `intake_forms` row). */
export interface IntakeFormDef {
  /** The node `type` a valid submission creates (e.g. `task`). */
  targetType: string;
  fields: IntakeFieldDef[];
}

/** Hard ceiling on a single string field's length when a per-field max is not set (oversize guard). */
export const DEFAULT_MAX_STRING_LENGTH = 10_000;
/** Hard ceiling on the number of input keys in a submission (deeply-nested/extra-field abuse guard). */
export const MAX_SUBMISSION_FIELDS = 200;

/**
 * Validate a raw anonymous submission against the form definition and project it onto the EXACT set of
 * mapped node properties (055 FR-018/FR-019). Throws {@link ValidationFailedError} (mapped to a 422,
 * never a 500) when a required field is missing, a value has the wrong type, a string is oversized, or
 * the payload is structurally abusive. Returns ONLY the mapped properties — any unmapped/extra input
 * field is ignored (no property injection): the returned object's keys are exactly the configured
 * `property` names for the fields that were present (and all required ones must be present).
 */
export function validateAndMapSubmission(
  def: IntakeFormDef,
  input: Record<string, unknown>,
): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationFailedError('Intake submission must be a JSON object', { reason: 'BAD_SHAPE' });
  }
  const keys = Object.keys(input);
  if (keys.length > MAX_SUBMISSION_FIELDS) {
    throw new ValidationFailedError('Intake submission has too many fields', {
      reason: 'TOO_MANY_FIELDS',
      count: keys.length,
      max: MAX_SUBMISSION_FIELDS,
    });
  }

  const mapped: Record<string, unknown> = {};
  for (const fieldDef of def.fields) {
    const present = Object.prototype.hasOwnProperty.call(input, fieldDef.field);
    const value = present ? input[fieldDef.field] : undefined;

    if (!present || value === undefined || value === null) {
      if (fieldDef.required) {
        throw new ValidationFailedError(`Missing required field '${fieldDef.field}'`, {
          reason: 'REQUIRED',
          field: fieldDef.field,
        });
      }
      continue;
    }

    mapped[fieldDef.property] = coerceField(fieldDef, value);
  }
  return mapped;
}

function coerceField(def: IntakeFieldDef, value: unknown): unknown {
  switch (def.type) {
    case 'string': {
      if (typeof value !== 'string') {
        throw new ValidationFailedError(`Field '${def.field}' must be a string`, {
          reason: 'WRONG_TYPE',
          field: def.field,
        });
      }
      const max = def.maxLength ?? DEFAULT_MAX_STRING_LENGTH;
      if (value.length > max) {
        throw new ValidationFailedError(`Field '${def.field}' is too long`, {
          reason: 'TOO_LONG',
          field: def.field,
          max,
        });
      }
      return value;
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ValidationFailedError(`Field '${def.field}' must be a number`, {
          reason: 'WRONG_TYPE',
          field: def.field,
        });
      }
      return value;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') {
        throw new ValidationFailedError(`Field '${def.field}' must be a boolean`, {
          reason: 'WRONG_TYPE',
          field: def.field,
        });
      }
      return value;
    }
    /* c8 ignore next */
    default:
      throw new ValidationFailedError(`Unknown field type`, { reason: 'WRONG_TYPE', field: def.field });
  }
}

/**
 * Parse a stored `field_map` jsonb value into a validated {@link IntakeFormDef}, rejecting a malformed
 * definition (never trusting an arbitrary stored shape). Used by the resolver before validating a
 * submission against it.
 */
export function parseFormDef(targetType: unknown, fieldMap: unknown): IntakeFormDef {
  if (typeof targetType !== 'string' || targetType.length === 0) {
    throw new ValidationFailedError('Intake form has no target type', { reason: 'BAD_FORM' });
  }
  if (fieldMap === null || typeof fieldMap !== 'object') {
    throw new ValidationFailedError('Intake form has no field map', { reason: 'BAD_FORM' });
  }
  const rawFields = (fieldMap as { fields?: unknown }).fields;
  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    throw new ValidationFailedError('Intake form has no fields', { reason: 'BAD_FORM' });
  }
  const fields: IntakeFieldDef[] = rawFields.map((f) => {
    const r = f as Record<string, unknown>;
    const type = r['type'];
    if (typeof r['field'] !== 'string' || typeof r['property'] !== 'string') {
      throw new ValidationFailedError('Intake field is malformed', { reason: 'BAD_FORM' });
    }
    if (type !== 'string' && type !== 'number' && type !== 'boolean') {
      throw new ValidationFailedError('Intake field has an invalid type', { reason: 'BAD_FORM' });
    }
    return {
      field: r['field'],
      property: r['property'],
      type,
      required: r['required'] === true,
      ...(typeof r['maxLength'] === 'number' ? { maxLength: r['maxLength'] } : {}),
    };
  });
  return { targetType, fields };
}
