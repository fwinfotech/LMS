/**
 * T066 — the QR SVG generator (FR-024/R6): a well-formed <svg> encoding the verify URL
 * deterministically (dependency-free; no raster lib, no browser).
 */
import { describe, expect, it } from 'vitest';
import { qrSvg } from '../src/attendance/certificate-qr.js';

describe('qrSvg (FR-024, R6)', () => {
  it('returns a well-formed SVG document', () => {
    const svg = qrSvg('/verify/certificates/abc123');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('</svg>');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<rect'); // contains module rects
  });

  it('is deterministic for the same input', () => {
    const url = '/verify/certificates/Zm9vYmFyYmF6cXV4';
    expect(qrSvg(url)).toBe(qrSvg(url));
  });

  it('differs for different inputs (encodes the payload)', () => {
    expect(qrSvg('/verify/certificates/aaaa1111')).not.toBe(
      qrSvg('/verify/certificates/bbbb2222'),
    );
  });

  it('handles a long verify URL (base64url 32-byte token)', () => {
    const token = Buffer.alloc(32, 7).toString('base64url');
    const svg = qrSvg(`/verify/certificates/${token}`);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('</svg>');
  });
});
