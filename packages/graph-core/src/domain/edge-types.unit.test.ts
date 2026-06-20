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
