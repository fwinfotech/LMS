import { describe, expect, it } from 'vitest';

import { LaunchClaims } from '../launch-claims';
import { deriveStandard, usesScormRuntime } from '../package-standard';

describe('PackageStandard derivation (052)', () => {
  it('derives xapi from a tincan manifest', () => {
    expect(deriveStandard({ manifestKind: 'tincan' })).toBe('xapi');
  });

  it('derives scorm_12 and scorm_2004 from the CAM schema version', () => {
    expect(deriveStandard({ manifestKind: 'imsmanifest', schemaVersion: '1.2' })).toBe('scorm_12');
    expect(deriveStandard({ manifestKind: 'imsmanifest', schemaVersion: '2004 4th Edition' })).toBe(
      'scorm_2004',
    );
  });

  it('rejects an unsupported schema version (fail-closed)', () => {
    expect(() => deriveStandard({ manifestKind: 'imsmanifest', schemaVersion: '0.9' })).toThrow();
  });

  it('gates the runtime path by standard', () => {
    expect(usesScormRuntime('scorm_12')).toBe(true);
    expect(usesScormRuntime('scorm_2004')).toBe(true);
    expect(usesScormRuntime('xapi')).toBe(false);
  });
});

describe('LaunchClaims (052)', () => {
  it('builds id_token claims ONLY from principal + placement (no client identity)', () => {
    const claims = LaunchClaims.forPrincipal({
      sub: 'learner-1',
      roles: LaunchClaims.rolesFor('learner'),
      contextId: 'course-1',
      resourceLinkId: 'rl-1',
      nonce: 'nonce-1',
      clientId: 'client-1',
      issuer: 'https://lumen.example',
      targetLinkUri: 'https://tool.example/launch',
    });
    const body = claims.toIdTokenClaims();
    expect(body.sub).toBe('learner-1');
    expect(body.aud).toBe('client-1');
    expect(body.nonce).toBe('nonce-1');
    expect(body['https://purl.imsglobal.org/spec/lti/claim/resource_link']).toEqual({ id: 'rl-1' });
    expect(body['https://purl.imsglobal.org/spec/lti/claim/roles']).toEqual([
      'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner',
    ]);
    expect(claims.sub).toBe('learner-1');
    expect(claims.resourceLinkId).toBe('rl-1');
  });

  it('maps instructor and learner to distinct LTI role IRIs', () => {
    expect(LaunchClaims.rolesFor('instructor')).toEqual([
      'http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor',
    ]);
    expect(LaunchClaims.rolesFor('learner')).toEqual([
      'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner',
    ]);
  });
});
