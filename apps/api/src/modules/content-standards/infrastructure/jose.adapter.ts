import {
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { JwksVerifierPort, LtiSignerPort } from '../domain/ports';

const b64url = (buf: Buffer): string => buf.toString('base64url');
const b64urlJson = (obj: unknown): string => b64url(Buffer.from(JSON.stringify(obj), 'utf8'));

/**
 * RS256 LTI launch signer (052, consumer/platform role). Signs the launch id_token with the platform
 * private key (secrets manager in prod; an ephemeral dev keypair when unset). The private key is never
 * logged (Art. V).
 */
@Injectable()
export class LtiSignerAdapter implements LtiSignerPort {
  private readonly privateKey: KeyObject;
  private readonly kid: string;

  constructor(config: AppConfigService) {
    const pem = config.ltiPlatformPrivateKeyPem;
    if (pem !== undefined && pem.length > 0) {
      this.privateKey = createPrivateKey(pem);
    } else {
      // Dev-only ephemeral key — production MUST set LTI_PLATFORM_PRIVATE_KEY_PEM.
      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      this.privateKey = privateKey;
    }
    this.kid = config.ltiPlatformKeyId;
  }

  async signIdToken(claims: Record<string, unknown>): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT', kid: this.kid };
    const body = { iat: now, exp: now + 300, ...claims };
    const signingInput = `${b64urlJson(header)}.${b64urlJson(body)}`;
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const sig = signer.sign(this.privateKey);
    return `${signingInput}.${b64url(sig)}`;
  }
}

interface Jwk {
  kty: string;
  n?: string;
  e?: string;
  kid?: string;
  alg?: string;
}

/**
 * Verifies a tool JWT (Deep Linking response / AGS bearer) against the tool's JWKS (052, Art. V). Fetches
 * the keyset, selects the key by `kid`, verifies the RS256 signature, and checks `aud`/`exp`. A tampered
 * or expired token, or one whose audience does not match the registered tool, is rejected.
 */
@Injectable()
export class JwksVerifierAdapter implements JwksVerifierPort {
  async verify(jwksUrl: string, token: string, audience: string): Promise<Record<string, unknown>> {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('malformed token');
    const header = decodeSegment(parts[0]) as { alg?: string; kid?: string };
    const payload = decodeSegment(parts[1]) as Record<string, unknown>;
    if (header.alg !== 'RS256') throw new Error('unsupported alg');

    const jwks = await this.fetchJwks(jwksUrl);
    const jwk = selectKey(jwks, header.kid);
    if (!jwk || jwk.kty !== 'RSA' || jwk.n === undefined || jwk.e === undefined) {
      throw new Error('no matching key');
    }
    const pub = jwkToPublicKey(jwk);
    const signingInput = `${parts[0]}.${parts[1]}`;
    const verifier = createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();
    const ok = verifier.verify(pub, Buffer.from(parts[2] ?? '', 'base64url'));
    if (!ok) throw new Error('bad signature');

    const exp = typeof payload.exp === 'number' ? payload.exp : undefined;
    if (exp !== undefined && exp * 1000 <= Date.now()) throw new Error('token expired');
    const aud = payload.aud;
    const audMatches = Array.isArray(aud) ? aud.includes(audience) : aud === audience;
    if (!audMatches) throw new Error('audience mismatch');
    return payload;
  }

  private async fetchJwks(jwksUrl: string): Promise<Jwk[]> {
    const res = await fetch(jwksUrl);
    if (!res.ok) throw new Error('jwks fetch failed');
    const body = (await res.json()) as { keys?: Jwk[] };
    return body.keys ?? [];
  }
}

const decodeSegment = (seg: string | undefined): unknown =>
  JSON.parse(Buffer.from(seg ?? '', 'base64url').toString('utf8'));

const selectKey = (keys: Jwk[], kid: string | undefined): Jwk | undefined =>
  kid !== undefined ? (keys.find((k) => k.kid === kid) ?? keys[0]) : keys[0];

const jwkToPublicKey = (jwk: Jwk): KeyObject =>
  createPublicKey({
    key: { kty: jwk.kty, n: jwk.n, e: jwk.e } as import('node:crypto').JsonWebKey,
    format: 'jwk',
  });
