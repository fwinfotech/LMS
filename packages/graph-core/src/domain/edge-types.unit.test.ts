import { describe, expect, it } from 'vitest';

import {
  DEPENDENCY_EDGE_TYPES,
  EdgeTypeRegistry,
  EPHEMERAL_EDGE_TYPES,
  RECOGNIZED_EDGE_TYPES,
  SYSTEM_EDGE_TYPES,
} from './edge-types';

describe('edge-types: viewing is recognized but never a durable/dependency edge (052, FR-012)', () => {
  it('registers viewing as a recognized edge type', () => {
    expect(RECOGNIZED_EDGE_TYPES).toContain('viewing');
    expect(new EdgeTypeRegistry().has('viewing')).toBe(true);
  });

  it('excludes viewing from the durable SYSTEM_EDGE_TYPES set', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('viewing')).toBe(false);
  });

  it('excludes viewing from the dependency/impact-traversal edge set', () => {
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('viewing')).toBe(false);
  });

  it('classifies viewing strictly as ephemeral', () => {
    expect(EPHEMERAL_EDGE_TYPES).toEqual(['viewing']);
  });
});

describe('edge-types: attached_to is a durable link but never a dependency edge (058, FR-004)', () => {
  it('registers attached_to as a recognized + durable system edge type', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('attached_to')).toBe(true);
    expect(RECOGNIZED_EDGE_TYPES).toContain('attached_to');
    expect(new EdgeTypeRegistry().has('attached_to')).toBe(true);
  });

  it('excludes attached_to from the dependency/impact-traversal edge set', () => {
    // An attached file is not a scheduling dependency — it must not enter cycle/impact traversal.
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('attached_to')).toBe(false);
  });
});
