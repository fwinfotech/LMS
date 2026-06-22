import { createHash, createVerify } from 'node:crypto';

import { SsoError } from './errors';
import type { IdpValidator, ValidatedIdentity } from './ports';

export interface SamlConfig {
  /** The expected IdP issuer / entity id (the <Issuer> in the response). */
  issuer: string;
  /** This SP's entity id — the expected <Audience>. */
  audience: string;
  /** The IdP's signing certificate, PEM-encoded (BEGIN CERTIFICATE). */
  certificatePem: string;
  /** Clock skew tolerance in seconds (default 60). */
  clockSkewSec?: number;
  /** Current time (epoch ms) — injected for deterministic tests. */
  now?: number;
}

/** Extract the text content of the first `<tag ...>content</tag>` (namespace-prefix tolerant). */
function tagText(xml: string, localName: string): string | undefined {
  const re = new RegExp(`<(?:[\\w-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${localName}>`, 'i');
  const m = re.exec(xml);
  return m ? m[1]!.trim() : undefined;
}

/** Extract the value of `attr="..."` from the first element whose local name is `localName`. */
function tagAttr(xml: string, localName: string, attr: string): string | undefined {
  const re = new RegExp(`<(?:[\\w-]+:)?${localName}\\b([^>]*)>`, 'i');
  const m = re.exec(xml);
  if (!m) return undefined;
  const am = new RegExp(`${attr}\\s*=\\s*"([^"]*)"`, 'i').exec(m[1]!);
  return am ? am[1]! : undefined;
}

/**
 * Verify an enveloped XML-DSIG RSA-SHA256 signature over the document (FR-002). This is a deliberately
 * narrow, dependency-free verifier ("ports before runtimes"): it confirms (1) the SignedInfo's
 * SignatureValue verifies under the configured certificate's public key, and (2) the DigestValue in
 * SignedInfo matches the SHA-256 of the document with the <Signature> element removed (the enveloped
 * transform). A tampered assertion changes the digest; a forged signature fails the RSA verify. A
 * production deployment can swap a full xml-dsig runtime behind the same {@link IdpValidator} port.
 */
function verifySignature(xml: string, certificatePem: string): void {
  const sigBlock = /<(?:[\w-]+:)?Signature\b[\s\S]*?<\/(?:[\w-]+:)?Signature>/i.exec(xml);
  if (!sigBlock) throw new SsoError('invalid_signature', 'SAML response is not signed');
  const signatureXml = sigBlock[0];

  const signedInfoMatch = /<(?:[\w-]+:)?SignedInfo\b[\s\S]*?<\/(?:[\w-]+:)?SignedInfo>/i.exec(signatureXml);
  if (!signedInfoMatch) throw new SsoError('invalid_signature', 'Signature has no SignedInfo');
  const signedInfo = signedInfoMatch[0];

  const signatureValue = tagText(signatureXml, 'SignatureValue');
  const digestValue = tagText(signatureXml, 'DigestValue');
  if (!signatureValue || !digestValue) throw new SsoError('invalid_signature', 'Signature is missing SignatureValue/DigestValue');

  // (1) RSA-SHA256 verify of SignedInfo under the cert's public key.
  let signatureOk = false;
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(signedInfo);
    verifier.end();
    signatureOk = verifier.verify(certificatePem, Buffer.from(signatureValue, 'base64'));
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) throw new SsoError('invalid_signature', 'SAML signature does not verify');

  // (2) Enveloped-transform digest: SHA-256 of the document with the Signature element stripped.
  const enveloped = xml.replace(signatureXml, '');
  const computedDigest = createHash('sha256').update(enveloped).digest('base64');
  if (computedDigest !== digestValue) {
    throw new SsoError('invalid_signature', 'SAML digest mismatch (response was tampered)');
  }
}

/**
 * Validate a (base64-encoded or raw) signed SAML 2.0 Response (FR-002): verify the signature, then the
 * Issuer, the AudienceRestriction, and the assertion's NotOnOrAfter expiry, and extract the NameID +
 * assertion id for replay defence. Any failure throws a typed {@link SsoError}; a
 * forged/tampered/expired/wrong-audience response never yields a {@link ValidatedIdentity}.
 */
export function validateSamlResponse(response: string, config: SamlConfig): ValidatedIdentity {
  let xml = response.trim();
  // Accept a base64-wrapped response (the SAML POST binding) as well as raw XML.
  if (!xml.startsWith('<')) {
    try {
      xml = Buffer.from(xml, 'base64').toString('utf8');
    } catch {
      throw new SsoError('malformed', 'SAML response is neither XML nor base64');
    }
  }
  if (!/<(?:[\w-]+:)?(Response|Assertion)\b/i.test(xml)) throw new SsoError('malformed', 'Not a SAML response');

  verifySignature(xml, config.certificatePem);

  const issuer = tagText(xml, 'Issuer');
  if (issuer !== config.issuer) throw new SsoError('invalid_issuer', 'SAML issuer mismatch');

  const audience = tagText(xml, 'Audience');
  if (audience !== config.audience) throw new SsoError('invalid_audience', 'SAML audience mismatch');

  const notOnOrAfter = tagAttr(xml, 'Conditions', 'NotOnOrAfter') ?? tagAttr(xml, 'SubjectConfirmationData', 'NotOnOrAfter');
  const now = config.now ?? Date.now();
  const skewMs = (config.clockSkewSec ?? 60) * 1000;
  let expiresAt = now + 5 * 60 * 1000;
  if (notOnOrAfter) {
    const exp = Date.parse(notOnOrAfter);
    if (Number.isNaN(exp)) throw new SsoError('malformed', 'Invalid NotOnOrAfter');
    if (now > exp + skewMs) throw new SsoError('expired', 'SAML assertion is expired');
    expiresAt = exp;
  }

  const subject = tagText(xml, 'NameID');
  if (!subject) throw new SsoError('malformed', 'SAML response has no NameID');

  const assertionId = tagAttr(xml, 'Assertion', 'ID') ?? tagAttr(xml, 'Response', 'ID');
  if (!assertionId) throw new SsoError('malformed', 'SAML response has no assertion ID');

  return {
    issuer: config.issuer,
    subject,
    assertionId,
    expiresAt,
    claims: { issuer, audience },
  };
}

/** An {@link IdpValidator} adapter for SAML responses. */
export class SamlValidator implements IdpValidator {
  constructor(private readonly config: SamlConfig) {}
  validate(assertion: string): ValidatedIdentity {
    return validateSamlResponse(assertion, this.config);
  }
}
