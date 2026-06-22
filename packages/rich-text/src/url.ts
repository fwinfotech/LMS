/**
 * Link-scheme allow-list (FR-007, Constitution VII). Only http(s) and mailto links are persisted or
 * rendered as anchors; anything else (javascript:, data:, vbscript:, file:, etc.) is rejected so no
 * script execution or remote-content injection can ride a link. Relative/anchor links are allowed.
 */
const ALLOWED_SCHEMES = ['http:', 'https:', 'mailto:'];

export function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  if (trimmed === '') return false;
  // Relative / fragment / query-only links carry no scheme and are safe.
  if (/^[#/?]/.test(trimmed)) return true;
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (!schemeMatch) return true; // no scheme -> relative path
  return ALLOWED_SCHEMES.includes(schemeMatch[1]!.toLowerCase() + ':');
}

/** Return the href if safe, otherwise null. */
export function safeHref(href: string): string | null {
  return isSafeHref(href) ? href.trim() : null;
}
