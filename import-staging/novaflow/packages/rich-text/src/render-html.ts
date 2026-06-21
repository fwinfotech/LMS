import { escapeAttr, escapeHtml } from './escape';
import { type Block, type DocModel, HEADING_LEVELS, type TextRun } from './schema';
import { safeHref } from './url';

/**
 * Render a {@link DocModel} to sanitized HTML (FR-006, FR-016). This is the single rendering path
 * shared by the live editor mirror, the historical preview, and the diff, so a version reconstructed
 * from the op log renders with identical structure to the live doc.
 *
 * The renderer is closed over the supported schema: it only ever emits the allowed tags, escapes all
 * text content, and limits link hrefs to the safe scheme allow-list — so its output is safe to inject
 * with `dangerouslySetInnerHTML` (no `<script>`, no remote `src`, no `javascript:` hrefs).
 */
function renderRun(run: TextRun): string {
  let html = escapeHtml(run.text);
  for (const mark of run.marks ?? []) {
    if (mark.type === 'bold') html = `<strong>${html}</strong>`;
    else if (mark.type === 'italic') html = `<em>${html}</em>`;
    else if (mark.type === 'code') html = `<code>${html}</code>`;
    else if (mark.type === 'link') {
      const href = safeHref(mark.href);
      // An unsafe href degrades to plain text rather than emitting a dangerous anchor.
      if (href) html = `<a href="${escapeAttr(href)}" rel="noopener noreferrer nofollow">${html}</a>`;
    }
  }
  return html;
}

function renderInline(runs: TextRun[]): string {
  return runs.map(renderRun).join('');
}

function renderBlock(block: Block): string {
  switch (block.type) {
    case 'paragraph':
      return `<p>${renderInline(block.content)}</p>`;
    case 'heading1':
    case 'heading2':
    case 'heading3': {
      const level = HEADING_LEVELS[block.type];
      return `<h${level}>${renderInline(block.content)}</h${level}>`;
    }
    case 'codeBlock':
      return `<pre><code>${renderInline(block.content)}</code></pre>`;
    case 'bulletList':
      return `<ul>${block.items.map((i) => `<li>${renderInline(i.content)}</li>`).join('')}</ul>`;
    case 'orderedList':
      return `<ol>${block.items.map((i) => `<li>${renderInline(i.content)}</li>`).join('')}</ol>`;
  }
}

export function renderHtml(model: DocModel): string {
  return model.blocks.map(renderBlock).join('');
}
