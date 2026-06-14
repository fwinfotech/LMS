import { extractJoinToken } from '../lib/join-token';

/**
 * Feature 002 — the join deep-link / pasted-link token extractor. Validates the
 * canonical `/join/<token>` path, a `?token=` query, and a bare token, plus the
 * empty/garbage rejection used to gate the Continue button.
 */
describe('extractJoinToken', () => {
  it('reads the token from a canonical /join/<token> link', () => {
    expect(extractJoinToken('https://app.example.com/join/abc123')).toBe(
      'abc123',
    );
  });

  it('reads the token from a ?token= query', () => {
    expect(extractJoinToken('https://app.example.com/j?token=xyz789')).toBe(
      'xyz789',
    );
  });

  it('treats a bare token as the token', () => {
    expect(extractJoinToken('  raw-token  ')).toBe('raw-token');
  });

  it('returns null for empty or structurally-invalid input', () => {
    expect(extractJoinToken('')).toBeNull();
    expect(extractJoinToken('https://example.com/no-token-here')).toBeNull();
  });
});
