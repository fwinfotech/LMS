import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { JwksVerifierAdapter, LtiSignerAdapter } from '../jose.adapter';
import { ManifestParserAdapter } from '../manifest-parser.adapter';

const SCORM_12 = `<?xml version="1.0"?>
<manifest identifier="m1">
  <metadata><schemaversion>1.2</schemaversion></metadata>
  <organizations><organization><item identifier="i1"/></organization></organizations>
  <resources>
    <resource identifier="r1" href="index.html" adlcp:scormtype="sco"/>
  </resources>
  <adlcp:masteryscore>80</adlcp:masteryscore>
</manifest>`;

const SCORM_2004 = `<?xml version="1.0"?>
<manifest identifier="m2">
  <metadata><schemaversion>2004 4th Edition</schemaversion></metadata>
  <resources><resource identifier="r1" href="start.html"/></resources>
</manifest>`;

const TINCAN = `<?xml version="1.0"?>
<tincan>
  <activities><activity id="act-1" type="course"><launch>index.html</launch></activity></activities>
  <result/>
</tincan>`;

describe('ManifestParserAdapter (052)', () => {
  const parser = new ManifestParserAdapter();

  it('parses a SCORM 1.2 manifest (standard, entryHref, graded)', () => {
    const r = parser.parse({ filename: 'imsmanifest.xml', content: SCORM_12 });
    expect(r.standard).toBe('scorm_12');
    expect(r.entryHref).toBe('index.html');
    expect(r.graded).toBe(true);
    expect(r.activities.length).toBeGreaterThan(0);
  });

  it('parses a SCORM 2004 manifest', () => {
    const r = parser.parse({ filename: 'imsmanifest.xml', content: SCORM_2004 });
    expect(r.standard).toBe('scorm_2004');
    expect(r.entryHref).toBe('start.html');
  });

  it('parses a tincan.xml (xAPI) manifest', () => {
    const r = parser.parse({ filename: 'tincan.xml', content: TINCAN });
    expect(r.standard).toBe('xapi');
    expect(r.entryHref).toBe('index.html');
  });

  it('rejects a malformed manifest with a machine-readable reason (fail-closed)', () => {
    expect(() => parser.parse({ filename: 'imsmanifest.xml', content: '<nope/>' })).toThrow();
  });

  it('rejects an unsupported SCORM schema version', () => {
    const bad = `<manifest><metadata><schemaversion>0.5</schemaversion></metadata><resources><resource href="x"/></resources></manifest>`;
    expect(() => parser.parse({ filename: 'imsmanifest.xml', content: bad })).toThrow();
  });
});

describe('LtiSignerAdapter + JwksVerifierAdapter (052)', () => {
  it('sign→verify round-trips and a tampered token fails', async () => {
    // Generate a keypair; sign with the private key, verify against the JWK public key.
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwk = publicKey.export({ format: 'jwk' });

    const signer = new LtiSignerAdapter({
      ltiPlatformPrivateKeyPem: pem,
      ltiPlatformKeyId: 'kid-1',
    } as never);
    const token = await signer.signIdToken({ aud: 'client-1', sub: 'learner-1' });

    // Stand up a verifier with a stubbed JWKS fetch (avoid network in unit tests).
    const verifier = new JwksVerifierAdapter();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'kid-1' }] }), {
        status: 200,
      })) as typeof fetch;
    try {
      const claims = await verifier.verify('https://jwks.example', token, 'client-1');
      expect(claims.sub).toBe('learner-1');

      // tamper the payload → verification fails
      const parts = token.split('.');
      const tampered = `${parts[0]}.${Buffer.from('{"aud":"client-1","sub":"evil"}').toString('base64url')}.${parts[2]}`;
      await expect(verifier.verify('https://jwks.example', tampered, 'client-1')).rejects.toThrow();

      // audience mismatch fails
      await expect(
        verifier.verify('https://jwks.example', token, 'other-client'),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
