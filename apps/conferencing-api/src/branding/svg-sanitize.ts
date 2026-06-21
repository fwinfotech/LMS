/**
 * Feature 017 (research R16) — minimal, dependency-light SVG sanitizer. An SVG logo is
 * served to public, unauthenticated join pages, so it MUST be stripped of executable
 * content before storage (XSS guard, Article I/XVII). This removes `<script>` elements,
 * inline event handlers (`on*=`), `javascript:` URLs, `<foreignObject>`, and external
 * entity / DOCTYPE declarations. It is a conservative scrub, not a full parser — the
 * accept-with-sanitization decision (R16) records PNG/JPEG/WebP as the fallback if this
 * proves insufficient in production.
 */
export function sanitizeSvg(svg: string): string {
  let out = svg;
  // Remove DOCTYPE / external entity declarations (XXE guard).
  out = out.replace(/<!DOCTYPE[\s\S]*?>/gi, '');
  out = out.replace(/<!ENTITY[\s\S]*?>/gi, '');
  // Remove <script>...</script> blocks (any casing / attributes).
  out = out.replace(/<script[\s\S]*?<\/script>/gi, '');
  out = out.replace(/<script[^>]*\/>/gi, '');
  // Remove <foreignObject> (can embed arbitrary HTML).
  out = out.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  // Strip inline event handlers: on...="..." / on...='...' / on...=value.
  out = out.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  // Neutralize javascript: URLs in href / xlink:href / src.
  out = out.replace(/((?:xlink:)?href|src)\s*=\s*"javascript:[^"]*"/gi, '$1="#"');
  out = out.replace(/((?:xlink:)?href|src)\s*=\s*'javascript:[^']*'/gi, "$1='#'");
  return out;
}
