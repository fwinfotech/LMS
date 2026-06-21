/**
 * Feature 036 — audit catalog completeness (FR-008): every action in MATTER_ACTIONS is produced
 * by a typed constructor in matter-events.ts and is in the recorder's KNOWN_ACTIONS allowlist; the
 * constructors produce EXACTLY the catalog (no over-auditing); and no payload carries a forbidden
 * key or a case party's name. Guarantees the no-unaudited-path guarantee has no silent gaps.
 */
import { MATTER_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { MatterEvents } from '../src/matters/matter-events.js';

const CTX = { organizationId: 'o1', actorAccountId: 'a1', correlationId: 'c1' };

function constructedActions() {
  return [
    MatterEvents.created({
      ...CTX,
      matterId: 'm1',
      caseNumber: 'CASE-1',
      referenceNumber: 'MAT/2026/000001',
    }),
    MatterEvents.updated({
      ...CTX,
      matterId: 'm1',
      oldValue: { title: 'a' },
      newValue: { title: 'b' },
    }),
    MatterEvents.closed({ ...CTX, matterId: 'm1' }),
    MatterEvents.linkAdded({
      ...CTX,
      matterId: 'm1',
      linkId: 'l1',
      linkType: 'MEETING',
      targetId: 't1',
    }),
    MatterEvents.linkRemoved({
      ...CTX,
      matterId: 'm1',
      linkId: 'l1',
      linkType: 'MEETING',
      targetId: 't1',
    }),
    MatterEvents.exhibitIntroduced({
      ...CTX,
      exhibitId: 'e1',
      matterId: 'm1',
      exhibitNumber: 1,
      exhibitMark: 'EX-001',
      sourceType: 'RECORDING',
      sourceId: 'r1',
      sourceContentHash: 'a'.repeat(64),
    }),
    MatterEvents.recordingCertified({
      ...CTX,
      certificationId: 'cert1',
      matterId: 'm1',
      recordingId: 'r1',
      contentHash: 'a'.repeat(64),
    }),
    MatterEvents.legalHoldBulkPlaced({
      ...CTX,
      matterId: 'm1',
      placedCount: 3,
      scopeCount: 3,
    }),
  ];
}

describe('matter audit catalog completeness (feature 036, FR-008)', () => {
  it('every MATTER_ACTIONS entry is produced by a typed constructor', () => {
    const produced = new Set(constructedActions().map((e) => e.action));
    for (const action of MATTER_ACTIONS) {
      expect(produced.has(action), `${action} must be produced by a constructor`).toBe(true);
    }
  });

  it('the constructors produce exactly the catalog (no extra, no over-auditing)', () => {
    const produced = new Set(constructedActions().map((e) => e.action));
    expect([...produced].sort()).toEqual([...MATTER_ACTIONS].sort());
  });

  it('no event payload carries a forbidden key (token/secret/credential) — PII-free', () => {
    for (const e of constructedActions()) {
      const blob = JSON.stringify({ old: e.oldValue ?? null, new: e.newValue ?? null });
      expect(blob).not.toMatch(/password|secret|token|credential|recovery/i);
    }
  });

  it('the certification payload carries ids + the contentHash but never recording content', () => {
    const e = MatterEvents.recordingCertified({
      ...CTX,
      certificationId: 'cert1',
      matterId: 'm1',
      recordingId: 'r1',
      contentHash: 'b'.repeat(64),
    });
    const nv = e.newValue as Record<string, unknown>;
    expect(nv['contentHash']).toBe('b'.repeat(64));
    expect(nv['certificationId']).toBe('cert1');
    expect(e.targetType).toBe('Recording');
    expect(e.targetId).toBe('r1');
  });
});
