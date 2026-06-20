import { ValidationFailedError } from '@novaflow/shared-kernel';

import type { Properties } from './types';

/**
 * Per-type property schemas (PRD §6.1: system types ship with validation; users define
 * custom types). A focused JSON-schema subset kept pure and dependency-light; swap for
 * ajv if full JSON-schema is needed. Unknown extra properties pass through (the graph is
 * intentionally flexible), declared ones are validated and defaulted.
 */
export type PropertyType = 'string' | 'number' | 'boolean' | 'date' | 'enum' | 'json';

export interface PropertySchema {
  type: PropertyType;
  required?: boolean;
  enum?: readonly string[];
  default?: unknown;
}

export interface NodeTypeDefinition {
  name: string;
  properties: Record<string, PropertySchema>;
}

const def = (name: string, properties: Record<string, PropertySchema>): NodeTypeDefinition => ({
  name,
  properties,
});

export const TASK_STATUSES = ['open', 'in_progress', 'blocked', 'done'] as const;

export const SYSTEM_NODE_TYPES: readonly NodeTypeDefinition[] = [
  def('Task', {
    title: { type: 'string', required: true },
    status: { type: 'enum', enum: TASK_STATUSES, default: 'open' },
    assignee: { type: 'string' },
    due: { type: 'date' },
    estimate: { type: 'number' },
    priority: { type: 'enum', enum: ['low', 'medium', 'high', 'urgent'] },
  }),
  def('Epic', {
    title: { type: 'string', required: true },
    status: { type: 'enum', enum: TASK_STATUSES, default: 'open' },
  }),
  def('Doc', {
    title: { type: 'string', required: true },
  }),
  def('Goal', {
    title: { type: 'string', required: true },
    target: { type: 'date' },
    // 046: `progress` stays registered as a LEGACY/derived field. It is no longer the source of
    // truth — Goal progress is computed on read as a downstream roll-up (see @novaflow/rollups).
    // The registry entry is preserved so existing nodes/tests that set it keep validating.
    progress: { type: 'number', default: 0 },
  }),
  // 046: Sprint (Iteration) — a time-boxed container. Member Tasks join via `part_of` edges
  // (Task part_of Sprint); no DDL, additive registry entry only (FR-023).
  def('Sprint', {
    name: { type: 'string', required: true },
    start: { type: 'date' },
    end: { type: 'date' },
  }),
  def('Person', {
    name: { type: 'string', required: true },
    email: { type: 'string' },
  }),
  // 050 collaboration: a Comment is a first-class graph node (Art. I). Its body rides the existing
  // @novaflow/crdt doc plumbing referenced by `bodyDocId`; `resolved` is an LWW scalar flag; `parentId`
  // records the immediate `part_of` target (a node or a parent Comment) for fast thread rendering. The
  // canonical attachment/authorship is the `part_of` / `created_by` edges — these properties are a
  // denormalized convenience kept consistent by the route handlers.
  def('Comment', {
    resolved: { type: 'boolean', default: false },
    bodyDocId: { type: 'string' },
    parentId: { type: 'string' },
  }),
  def('Team', {
    name: { type: 'string', required: true },
  }),
  // 054 time-tracking: a durable record of tracked work (replaces the evaporating Pomodoro component
  // state). startedAt/endedAt/durationSeconds are scalar facts; `source` distinguishes a focus session
  // from a manual log. Cross-field validity (end≥start, dur≥0, ≤24h) is enforced by the route's pure
  // validateTimeEntry guard (machine-readable codes, never a 500) — this registry only type-checks the
  // individual fields. Ownership rides nodes.created_by; the task link rides a `tracked_for` edge.
  def('TimeEntry', {
    startedAt: { type: 'date', required: true },
    endedAt: { type: 'date', required: true },
    durationSeconds: { type: 'number', required: true },
    source: { type: 'enum', enum: ['focus', 'manual'], default: 'manual' },
    note: { type: 'string' },
  }),
  def('ExternalObject', {
    source: { type: 'string', required: true },
    externalId: { type: 'string', required: true },
    url: { type: 'string' },
  }),
  // 058: an attachment is a first-class graph node (FR-003); its bytes live in object storage, never
  // in the node. status moves forward pending → ready → removed. storedSize/checksum/finalizedAt are
  // recorded at finalize (not present on a pending node, so they are optional).
  def('attachment', {
    filename: { type: 'string', required: true },
    contentType: { type: 'string', required: true },
    declaredSize: { type: 'number', required: true },
    storageKey: { type: 'string', required: true },
    status: { type: 'enum', enum: ['pending', 'ready', 'removed'], default: 'pending' },
    uploadedBy: { type: 'string' },
    storedSize: { type: 'number' },
    checksum: { type: 'string' },
    finalizedAt: { type: 'date' },
  }),
  // 051 notifications: a notification is a first-class graph node (Art. I — no shadow store). One node
  // per delivered/pending signal for ONE recipient. The routing trace (`decide()` output) and the
  // recipient/actor/source references ride node properties; the link to the subject is a `notified_about`
  // edge. status moves pending → sent/read → failed. These properties are denormalized convenience kept
  // consistent by the notification service; the canonical subject link is the edge.
  def('notification', {
    recipientId: { type: 'string', required: true },
    actorId: { type: 'string' },
    kind: { type: 'string', required: true },
    importance: { type: 'enum', enum: ['low', 'normal', 'high', 'urgent'], default: 'normal' },
    channel: { type: 'enum', enum: ['in_app', 'email', 'push'], default: 'in_app' },
    status: { type: 'enum', enum: ['pending', 'sent', 'read', 'failed'], default: 'pending' },
    action: { type: 'enum', enum: ['deliver', 'batch', 'defer'] },
    scheduledFor: { type: 'date' },
    reasons: { type: 'json' },
    summary: { type: 'string' },
    sourceId: { type: 'string' },
    dedupKey: { type: 'string' },
  }),
];

function checkType(schema: PropertySchema, value: unknown): string | null {
  switch (schema.type) {
    case 'string':
      return typeof value === 'string' ? null : 'must be a string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number';
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be a boolean';
    case 'date': {
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return 'must be an ISO date';
      return null;
    }
    case 'enum':
      return typeof value === 'string' && schema.enum?.includes(value)
        ? null
        : `must be one of ${schema.enum?.join(', ')}`;
    case 'json':
      return null;
    default:
      return 'unknown property type';
  }
}

export class NodeTypeRegistry {
  private readonly types = new Map<string, NodeTypeDefinition>();

  constructor(seed: readonly NodeTypeDefinition[] = SYSTEM_NODE_TYPES) {
    for (const t of seed) this.register(t);
  }

  register(definition: NodeTypeDefinition): void {
    this.types.set(definition.name, definition);
  }

  has(name: string): boolean {
    return this.types.has(name);
  }

  list(): NodeTypeDefinition[] {
    return [...this.types.values()];
  }

  /** Validate + apply defaults; throws ValidationFailedError with a per-field error map. */
  validate(type: string, properties: Properties = {}): Properties {
    const definition = this.types.get(type);
    if (!definition) throw new ValidationFailedError(`Unknown node type: ${type}`, { type });

    const out: Properties = {};
    const errors: Record<string, string> = {};

    for (const [key, schema] of Object.entries(definition.properties)) {
      const value = properties[key];
      if (value === undefined || value === null) {
        if (schema.default !== undefined) {
          out[key] = schema.default;
        } else if (schema.required) {
          errors[key] = 'required';
        }
        continue;
      }
      const err = checkType(schema, value);
      if (err) errors[key] = err;
      else out[key] = value;
    }

    // Pass through custom/unknown properties unchanged.
    for (const [key, value] of Object.entries(properties)) {
      if (!(key in definition.properties)) out[key] = value;
    }

    if (Object.keys(errors).length > 0) {
      throw new ValidationFailedError(`Invalid properties for ${type}`, { errors });
    }
    return out;
  }
}
