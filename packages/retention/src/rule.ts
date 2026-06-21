import { parse } from '@novaflow/novaql';
import { ParseError } from '@novaflow/shared-kernel';

/** A retention rule (057, FR-027): NovaQL scope query + age threshold + action=tombstone. */
export interface RetentionRule {
  id: string;
  workspaceId: string;
  name: string;
  scopeQuery: string;
  /** Age threshold in seconds; data older than this (and in scope, not held) is swept. */
  ageSeconds: number;
  action: 'tombstone';
  status: 'enabled' | 'disabled';
}

export interface RetentionRuleInput {
  name: string;
  scopeQuery: string;
  ageSeconds: number;
  action?: 'tombstone';
}

/** The validated, parse-ready rule shape (the scope query parsed once at definition time). */
export interface ValidatedRule extends RetentionRuleInput {
  action: 'tombstone';
}

/**
 * Validate a retention rule at DEFINITION time (057, FR-027, SC-013). The scope query is parsed by the
 * existing `@novaflow/novaql` parser so a malformed query surfaces a precise line/col {@link ParseError}
 * — NEVER a raw throw and never a silently-broken rule the sweeper later acts on. The age threshold must
 * be a positive integer; the action must be `tombstone` (the only supported removal action in v1).
 */
export function validateRule(input: RetentionRuleInput): ValidatedRule {
  // Parse the scope query — re-throws the parser's line/col ParseError verbatim on a bad query.
  parse(input.scopeQuery);

  if (!Number.isInteger(input.ageSeconds) || input.ageSeconds <= 0) {
    throw new ParseError('age threshold must be a positive integer number of seconds', 1, 1);
  }
  const action = input.action ?? 'tombstone';
  if (action !== 'tombstone') {
    throw new ParseError(`unsupported retention action '${action}' (only 'tombstone')`, 1, 1);
  }
  return { name: input.name, scopeQuery: input.scopeQuery, ageSeconds: input.ageSeconds, action };
}
