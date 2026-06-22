import { describe, expect, it } from 'vitest';

import { renderHtml } from './render-html';
import { sanitizeHtml } from './sanitize';

/**
 * Paste sanitization (FR-007, Constitution VII): `<script>` stripped, remote `src` removed, non-safe
 * link schemes dropped, unsupported nodes coerced — the document is never corrupted and never carries
 * executable or remote-loading markup.
 */
describe('sanitizeHtml', () => {
  it('strips <script> entirely', () => {
    const doc = sanitizeHtml('<p>Hello</p><script>alert(1)</script>');
    const html = renderHtml(doc);
    expect(html).not.toContain('alert');
    expect(html).toContain('<p>Hello</p>');
  });

  it('drops <style>, <iframe> and remote <img> src', () => {
    const doc = sanitizeHtml(
      '<style>body{}</style><iframe src="http://evil"></iframe><p>Text<img src="http://tracker/x.png"></p>',
    );
    const html = renderHtml(doc);
    expect(html).not.toContain('iframe');
    expect(html).not.toContain('src=');
    expect(html).not.toContain('tracker');
    expect(html).toContain('Text');
  });

  it('drops a javascript: link scheme but keeps the text', () => {
    const doc = sanitizeHtml('<p><a href="javascript:alert(1)">click</a></p>');
    const html = renderHtml(doc);
    expect(html).not.toContain('javascript');
    expect(html).not.toContain('<a ');
    expect(html).toContain('click');
  });

  it('keeps an http(s) link', () => {
    const doc = sanitizeHtml('<p><a href="https://ok.com">ok</a></p>');
    const html = renderHtml(doc);
    expect(html).toContain('<a href="https://ok.com"');
  });

  it('coerces supported inline + block markup', () => {
    const doc = sanitizeHtml('<h2>H</h2><p><b>bold</b> and <em>italic</em></p><ul><li>x</li></ul>');
    expect(doc.blocks[0]).toEqual({ type: 'heading2', content: [{ text: 'H' }] });
    expect(renderHtml(doc)).toContain('<strong>bold</strong>');
    expect(renderHtml(doc)).toContain('<em>italic</em>');
    expect(renderHtml(doc)).toContain('<ul><li>x</li></ul>');
  });

  it('unwraps unsupported tags, keeping their text', () => {
    const doc = sanitizeHtml('<p>A <span style="color:red">colored</span> word</p>');
    expect(renderHtml(doc)).toContain('A colored word');
    expect(renderHtml(doc)).not.toContain('span');
    expect(renderHtml(doc)).not.toContain('style');
  });

  it('never produces empty/corrupt output for garbage input', () => {
    const doc = sanitizeHtml('<<>><script');
    expect(doc.blocks.length).toBeGreaterThanOrEqual(1);
  });
});
