/**
 * Extracts a join token from a pasted link or raw token. The join deep link the
 * web/admin surfaces share looks like `https://…/join/<token>` (the token is the
 * last path segment) or carries it as a `?token=` / `#token=` query. A bare
 * token (no slashes) is returned as-is. Mirrors how apps/web's JoinPage reads
 * the `:joinToken` route param — here the mobile entry must also accept a pasted
 * URL. Returns null when nothing token-like is present.
 */
export function extractJoinToken(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;

  // A query/fragment `token=` wins if present.
  const queryMatch = /[?#&]token=([^&\s]+)/.exec(trimmed);
  if (queryMatch?.[1] !== undefined) {
    return decodeURIComponent(queryMatch[1]);
  }

  // A `/join/<token>` path segment (the canonical deep link).
  const pathMatch = /\/join\/([^/?#\s]+)/.exec(trimmed);
  if (pathMatch?.[1] !== undefined) {
    return decodeURIComponent(pathMatch[1]);
  }

  // No URL structure → treat the whole input as a bare token.
  if (!trimmed.includes('/') && !trimmed.includes(' ')) {
    return trimmed;
  }

  return null;
}
