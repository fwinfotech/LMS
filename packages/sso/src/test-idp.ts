import { createHash, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';

/** A test IdP: an RSA keypair + helpers to mint signed OIDC ID tokens and SAML responses. */
export interface TestIdp {
  privateKey: KeyObject;
  publicKey: KeyObject;
  certificatePem: string;
  jwk: Record<string, unknown>;
}

export function makeTestIdp(): TestIdp {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  // Export the public key both as a JWK (for OIDC JWKS) and as PEM (we use SPKI PEM as the SAML cert
  // surrogate — the verifier only needs the public key material, not a real X.509 wrapper).
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  const certificatePem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey, publicKey, certificatePem, jwk };
}

const b64url = (buf: Buffer): string =>
  buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

/** Mint a signed RS256 OIDC ID token from a claims object. */
export function signIdToken(idp: TestIdp, claims: Record<string, unknown>, kid = 'test-kid'): string {
  const header = b64url(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const payload = b64url(Buffer.from(JSON.stringify(claims)));
  const signingInput = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const sig = b64url(signer.sign(idp.privateKey));
  return `${signingInput}.${sig}`;
}

/** The JWKS key object (RSA public key as JWK with a kid). */
export function jwksKey(idp: TestIdp, kid = 'test-kid'): Record<string, unknown> {
  return { ...idp.jwk, kid, alg: 'RS256', use: 'sig' };
}

export interface SamlOptions {
  issuer: string;
  audience: string;
  nameId: string;
  assertionId?: string;
  notOnOrAfter?: string;
}

/**
 * Build a signed enveloped SAML Response matching the narrow verifier's expectations: an enveloped
 * RSA-SHA256 signature over the SignedInfo whose DigestValue is the SHA-256 of the response with the
 * Signature element removed.
 */
export function signSamlResponse(idp: TestIdp, opts: SamlOptions): string {
  const assertionId = opts.assertionId ?? `_assertion_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const notOnOrAfter = opts.notOnOrAfter ?? new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const unsigned =
    `<samlp:Response ID="_resp_${assertionId}" xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol">` +
    `<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${opts.issuer}</saml:Issuer>` +
    `<saml:Assertion ID="${assertionId}" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">` +
    `<saml:Subject><saml:NameID>${opts.nameId}</saml:NameID></saml:Subject>` +
    `<saml:Conditions NotOnOrAfter="${notOnOrAfter}">` +
    `<saml:AudienceRestriction><saml:Audience>${opts.audience}</saml:Audience></saml:AudienceRestriction>` +
    `</saml:Conditions>` +
    `</saml:Assertion>` +
    `</samlp:Response>`;

  // The enveloped digest is SHA-256 of the document MINUS the (yet-to-be-inserted) Signature element —
  // i.e. exactly the `unsigned` string, since the verifier strips the whole <Signature> block.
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
  const signatureValue = signer.sign(idp.privateKey).toString('base64');
  const signature =
    `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${signedInfo}` +
    `<ds:SignatureValue>${signatureValue}</ds:SignatureValue></ds:Signature>`;

  // Insert the Signature just before </Response> (enveloped).
  return unsigned.replace('</samlp:Response>', `${signature}</samlp:Response>`);
}
