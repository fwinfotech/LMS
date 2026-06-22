import { describe, expect, it } from 'vitest';

import { SsoError } from './errors';
import { type SamlConfig, validateSamlResponse } from './saml';
import { makeTestIdp, signSamlResponse } from './test-idp';

const idp = makeTestIdp();
const ISS = 'https://saml-idp.example.com';
const AUD = 'novaflow-sp';
const NOW = Date.UTC(2026, 5, 20, 12, 0, 0);
const cfg = (): SamlConfig => ({ issuer: ISS, audience: AUD, certificatePem: idp.certificatePem, now: NOW });

const validResponse = () =>
  signSamlResponse(idp, {
    issuer: ISS,
    audience: AUD,
    nameId: 'saml-user-1',
    assertionId: '_a1',
    notOnOrAfter: new Date(NOW + 5 * 60 * 1000).toISOString(),
  });

describe('SAML response validation (057, FR-002)', () => {
  it('accepts a valid signed response and extracts NameID + assertion id', () => {
    const id = validateSamlResponse(validResponse(), cfg());
    expect(id.subject).toBe('saml-user-1');
    expect(id.assertionId).toBe('_a1');
    expect(id.issuer).toBe(ISS);
  });

  it('accepts the same response base64-wrapped (POST binding)', () => {
    const wrapped = Buffer.from(validResponse()).toString('base64');
    expect(validateSamlResponse(wrapped, cfg()).subject).toBe('saml-user-1');
  });

  it('rejects a forged signature (signed by a different IdP)', () => {
    const other = makeTestIdp();
    const forged = signSamlResponse(other, { issuer: ISS, audience: AUD, nameId: 'x', assertionId: '_f' });
    try {
      validateSamlResponse(forged, cfg());
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as SsoError).reason).toBe('invalid_signature');
    }
  });

  it('rejects a tampered response (NameID changed after signing)', () => {
    const tampered = validResponse().replace('saml-user-1', 'attacker');
    expect(() => validateSamlResponse(tampered, cfg())).toThrow(SsoError);
  });

  it('rejects a wrong audience', () => {
    try {
      validateSamlResponse(validResponse(), { ...cfg(), audience: 'someone-else' });
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as SsoError).reason).toBe('invalid_audience');
    }
  });

  it('rejects a wrong issuer', () => {
    try {
      validateSamlResponse(validResponse(), { ...cfg(), issuer: 'https://evil' });
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as SsoError).reason).toBe('invalid_issuer');
    }
  });

  it('rejects an expired assertion', () => {
    const expired = signSamlResponse(idp, {
      issuer: ISS,
      audience: AUD,
      nameId: 'saml-user-1',
      assertionId: '_e1',
      notOnOrAfter: new Date(NOW - 60 * 60 * 1000).toISOString(),
    });
    try {
      validateSamlResponse(expired, cfg());
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as SsoError).reason).toBe('expired');
    }
  });

  it('rejects an unsigned response without a raw throw', () => {
    const unsigned = '<samlp:Response xmlns:samlp="urn:x"><saml:Issuer>x</saml:Issuer></samlp:Response>';
    expect(() => validateSamlResponse(unsigned, cfg())).toThrow(SsoError);
  });
});
