import { describe, expect, it } from 'vitest';

import { renderHtml } from './render-html';
import { renderText } from './render-text';
import { type DocModel } from './schema';

/**
 * Each supported format renders to the expected structure with no raw-markup leakage (FR-006, SC-002):
 * the visible text never contains markup symbols, and the renderer only ever emits allowed tags.
 */
describe('renderHtml', () => {
  it('renders every supported block format', () => {
    const doc: DocModel = {
      blocks: [
        { type: 'heading1', content: [{ text: 'Title' }] },
        { type: 'heading2', content: [{ text: 'Sub' }] },
        { type: 'heading3', content: [{ text: 'Subsub' }] },
        { type: 'paragraph', content: [{ text: 'Body' }] },
        { type: 'codeBlock', content: [{ text: 'const x = 1' }] },
        { type: 'bulletList', items: [{ content: [{ text: 'a' }] }, { content: [{ text: 'b' }] }] },
        { type: 'orderedList', items: [{ content: [{ text: 'one' }] }] },
      ],
    };
    const html = renderHtml(doc);
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<h2>Sub</h2>');
    expect(html).toContain('<h3>Subsub</h3>');
    expect(html).toContain('<p>Body</p>');
    expect(html).toContain('<pre><code>const x = 1</code></pre>');
    expect(html).toContain('<ul><li>a</li><li>b</li></ul>');
    expect(html).toContain('<ol><li>one</li></ol>');
  });

  it('renders every supported inline mark', () => {
    const doc: DocModel = {
      blocks: [
        {
          type: 'paragraph',
          content: [
            { text: 'b', marks: [{ type: 'bold' }] },
            { text: 'i', marks: [{ type: 'italic' }] },
            { text: 'c', marks: [{ type: 'code' }] },
            { text: 'link', marks: [{ type: 'link', href: 'https://x.com' }] },
          ],
        },
      ],
    };
    const html = renderHtml(doc);
    expect(html).toContain('<strong>b</strong>');
    expect(html).toContain('<em>i</em>');
    expect(html).toContain('<code>c</code>');
    expect(html).toContain('<a href="https://x.com" rel="noopener noreferrer nofollow">link</a>');
  });

  it('escapes text so no raw markup leaks', () => {
    const doc: DocModel = {
      blocks: [{ type: 'paragraph', content: [{ text: '<script>alert(1)</script> & "quotes"' }] }],
    };
    const html = renderHtml(doc);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp;');
  });

  it('demotes an unsafe link to plain text', () => {
    const doc: DocModel = {
      blocks: [
        { type: 'paragraph', content: [{ text: 'evil', marks: [{ type: 'link', href: 'javascript:alert(1)' }] }] },
      ],
    };
    const html = renderHtml(doc);
    expect(html).not.toContain('href');
    expect(html).toContain('evil');
  });
});

describe('renderText', () => {
  it('projects to plain text with list markers and no markup', () => {
    const doc: DocModel = {
      blocks: [
        { type: 'heading1', content: [{ text: 'Title' }] },
        { type: 'bulletList', items: [{ content: [{ text: 'a' }] }] },
        { type: 'orderedList', items: [{ content: [{ text: 'one' }] }] },
      ],
    };
    expect(renderText(doc)).toBe('Title\n• a\n1. one');
  });
});
