import { createHash, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';

/** A local test IdP (mirrors @novaflow/sso's test fixture) for the sync-server SSO integration tests. */
export interface TestIdp {
  privateKey: KeyObject;
  certificatePem: string;
  jwk: Record<string, unknown>;
}

export function makeTestIdp(): TestIdp {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey,
    certificatePem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    jwk: publicKey.export({ format: 'jwk' }) as Record<string, unknown>,
  };
}

const b64url = (buf: Buffer): string =>
  buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

export function jwksKey(idp: TestIdp, kid = 'test-kid'): Record<string, unknown> {
  return { ...idp.jwk, kid, alg: 'RS256', use: 'sig' };
}

export function signIdToken(idp: TestIdp, claims: Record<string, unknown>, kid = 'test-kid'): string {
  const header = b64url(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const payload = b64url(Buffer.from(JSON.stringify(claims)));
  const signingInput = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  return `${signingInput}.${b64url(signer.sign(idp.privateKey))}`;
}

export interface SamlOptions {
  issuer: string;
  audience: string;
  nameId: string;
  assertionId?: string;
  notOnOrAfter?: string;
}

export function signSamlResponse(idp: TestIdp, opts: SamlOptions): string {
  const assertionId = opts.assertionId ?? `_a_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const notOnOrAfter = opts.notOnOrAfter ?? new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const unsigned =
    `<samlp:Response ID="_resp_${assertionId}" xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol">` +
    `<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${opts.issuer}</saml:Issuer>` +
    `<saml:Assertion ID="${assertionId}" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">` +
    `<saml:Subject><saml:NameID>${opts.nameId}</saml:NameID></saml:Subject>` +
    `<saml:Conditions NotOnOrAfter="${notOnOrAfter}">` +
    `<saml:AudienceRestriction><saml:Audience>${opts.audience}</saml:Audience></saml:AudienceRestriction>` +
    `</saml:Conditions></saml:Assertion></samlp:Response>`;
  const digest = createHash('sha256').update(unsigned).digest('base64');
  const signedInfo =
    `<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">` +
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>` +
    `<ds:Reference URI="#${assertionId}"><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference>` +
    `</ds:SignedInfo>`;
  const signer = createSign('RSA-SHA256');
  signer.update(signedInfo);
  signer.end();
  const signature =
    `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${signedInfo}` +
    `<ds:SignatureValue>${signer.sign(idp.privateKey).toString('base64')}</ds:SignatureValue></ds:Signature>`;
  return unsigned.replace('</samlp:Response>', `${signature}</samlp:Response>`);
}
