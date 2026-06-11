/**
 * T021 — pure unit test for the role→grant mapping (US6, SC-009, R7). No DB, no
 * SDK network: it exercises the resolver that maps a resolved role to
 * MediaParticipantRole + LiveKit grant. HOST/PARTICIPANT publish+subscribe;
 * OBSERVER subscribe-only (no disruptive publish). The grant is scoped to exactly
 * one room and bound to the identity at mint time (asserted in the integration
 * suites; here we assert the pure capability mapping).
 */
import { describe, expect, it } from 'vitest';
import { MediaParticipantRole } from '@repo/database';
import { grantForRole } from '../src/media/media-server.port.js';
import {
  capabilitiesFor,
  resolveParticipantRole,
} from '../src/media/media.mappers.js';

describe('Media role→grant mapping (T021, SC-009)', () => {
  // Feature 005 added `canPublishScreenShare` to the grant (default-deny: false on
  // the BASE credential; only an authorized share-start augments it). It is NOT a
  // base wire capability (capabilitiesFor omits it).
  it('HOST → publish + subscribe + publishData, no base screen-share publish', () => {
    expect(grantForRole(MediaParticipantRole.HOST)).toEqual({
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canPublishScreenShare: false,
    });
  });

  it('PARTICIPANT → publish + subscribe + publishData, no base screen-share publish', () => {
    expect(grantForRole(MediaParticipantRole.PARTICIPANT)).toEqual({
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canPublishScreenShare: false,
    });
  });

  it('OBSERVER → subscribe-only, no disruptive publish (US6-AS3)', () => {
    expect(grantForRole(MediaParticipantRole.OBSERVER)).toEqual({
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
      canPublishScreenShare: false,
    });
    expect(capabilitiesFor(MediaParticipantRole.OBSERVER)).toEqual({
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
    });
  });

  it('resolveParticipantRole: host token → HOST', () => {
    expect(resolveParticipantRole(null, true)).toBe(MediaParticipantRole.HOST);
    expect(resolveParticipantRole('HOST', false)).toBe(MediaParticipantRole.HOST);
  });

  it('resolveParticipantRole: an assistant/observation arrival → OBSERVER', () => {
    expect(resolveParticipantRole('ASSISTANT', false)).toBe(
      MediaParticipantRole.OBSERVER,
    );
  });

  it('resolveParticipantRole: a plain participant/guest → PARTICIPANT', () => {
    expect(resolveParticipantRole(null, false)).toBe(
      MediaParticipantRole.PARTICIPANT,
    );
  });
});
