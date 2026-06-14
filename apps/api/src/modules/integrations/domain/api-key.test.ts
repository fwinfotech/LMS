import { describe, expect, it } from 'vitest';

import { apiKeyMatches, generateApiKey, hashApiKey, parseApiKey } from './api-key';

describe('api key', () => {
  it('generates a prefixed plaintext and stores only its hash', () => {
    const k = generateApiKey();
    expect(k.plaintext.startsWith(`${k.prefix}.`)).toBe(true);
    expect(k.prefix.startsWith('lk_')).toBe(true);
    expect(k.keyHash).toBe(hashApiKey(k.plaintext));
    expect(k.keyHash).not.toContain(k.plaintext); // hash is not the secret
  });

  it('parseApiKey extracts the prefix and rejects malformed keys', () => {
    expect(parseApiKey('lk_abcd1234.secretpart')).toEqual({ prefix: 'lk_abcd1234' });
    expect(parseApiKey('nope')).toBeNull();
    expect(parseApiKey('.x')).toBeNull();
    expect(parseApiKey('xx_y.z')).toBeNull();
  });

  it('apiKeyMatches is true only for the exact plaintext', () => {
    const k = generateApiKey();
    expect(apiKeyMatches(k.plaintext, k.keyHash)).toBe(true);
    expect(apiKeyMatches(`${k.plaintext}x`, k.keyHash)).toBe(false);
  });
});
