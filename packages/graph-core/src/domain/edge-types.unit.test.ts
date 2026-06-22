import { describe, expect, it } from 'vitest';

import {
  DEPENDENCY_EDGE_TYPES,
  EdgeTypeRegistry,
  EPHEMERAL_EDGE_TYPES,
  isReservedEdgeType,
  RECOGNIZED_EDGE_TYPES,
  RESERVED_EDGE_TYPES,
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

describe('edge-types: 050 collaboration registrations (reacted_to / subscribed_to)', () => {
  it('registers reacted_to + subscribed_to as durable system + recognized edge types', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('reacted_to')).toBe(true);
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('subscribed_to')).toBe(true);
    expect(RECOGNIZED_EDGE_TYPES).toContain('reacted_to');
    expect(RECOGNIZED_EDGE_TYPES).toContain('subscribed_to');
    const reg = new EdgeTypeRegistry();
    expect(reg.has('reacted_to')).toBe(true);
    expect(reg.has('subscribed_to')).toBe(true);
  });

  it('keeps mentions a recognized system edge (reused by 050) and excludes both from dependency traversal', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('mentions')).toBe(true);
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('reacted_to')).toBe(false);
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('subscribed_to')).toBe(false);
  });
});

describe('edge-types: 051 notified_about registration (T005)', () => {
  it('registers notified_about as a durable system + recognized edge type', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('notified_about')).toBe(true);
    expect(RECOGNIZED_EDGE_TYPES).toContain('notified_about');
    expect(new EdgeTypeRegistry().has('notified_about')).toBe(true);
  });

  it('does NOT re-register subscribed_to (owned by Epic 050 — appears exactly once)', () => {
    const occurrences = (SYSTEM_EDGE_TYPES as readonly string[]).filter((t) => t === 'subscribed_to');
    expect(occurrences).toHaveLength(1);
  });

  it('excludes notified_about from dependency traversal (a notification link is not a scheduling edge)', () => {
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('notified_about')).toBe(false);
  });
});

describe('edge-types: 054 tracked_for registration (T007)', () => {
  it('registers tracked_for as a durable system + recognized edge type', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('tracked_for')).toBe(true);
    expect(RECOGNIZED_EDGE_TYPES).toContain('tracked_for');
    expect(new EdgeTypeRegistry().has('tracked_for')).toBe(true);
  });

  it('excludes tracked_for from dependency traversal (tracked time is not a scheduling edge)', () => {
    // A TimeEntry→Task link must never enter dependency/impact/cycle traversal.
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('tracked_for')).toBe(false);
  });
});

describe('edge-types: 057 membership + legal_hold registration (T009/T010)', () => {
  it('registers membership as a durable system + recognized edge type (SCIM group membership)', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('membership')).toBe(true);
    expect(RECOGNIZED_EDGE_TYPES).toContain('membership');
    expect(new EdgeTypeRegistry().has('membership')).toBe(true);
  });

  it('registers legal_hold as a durable system + recognized edge type (the deletion veto edge)', () => {
    expect((SYSTEM_EDGE_TYPES as readonly string[]).includes('legal_hold')).toBe(true);
    expect(RECOGNIZED_EDGE_TYPES).toContain('legal_hold');
    expect(new EdgeTypeRegistry().has('legal_hold')).toBe(true);
  });

  it('reserves legal_hold so it can never be minted via the generic edge surface (veto cannot be forged)', () => {
    expect((RESERVED_EDGE_TYPES as readonly string[]).includes('legal_hold')).toBe(true);
    expect(isReservedEdgeType('legal_hold')).toBe(true);
  });

  it('does NOT reserve membership (it is created through the SCIM path but is not a veto/grant edge)', () => {
    expect(isReservedEdgeType('membership')).toBe(false);
  });

  it('excludes membership + legal_hold from dependency traversal', () => {
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('membership')).toBe(false);
    expect((DEPENDENCY_EDGE_TYPES as readonly string[]).includes('legal_hold')).toBe(false);
  });
});
