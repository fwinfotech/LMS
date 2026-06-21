import { renderHtml, sanitizeHtml } from '@novaflow/rich-text';
import { Extension } from '@tiptap/core';
import Link from '@tiptap/extension-link';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ySyncPlugin } from 'y-prosemirror';

import { RichDocSession } from '../lib/doc-sync';
import { useClient } from '../lib/runtime-context';
import { button, input, theme } from '../theme';
import { ErrorBoundary } from './error-boundary';
import { ErrorBanner } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 13 } as const;

const toolbarBtn = (active: boolean) => ({
  ...input,
  cursor: 'pointer',
  padding: '4px 8px',
  background: active ? theme.accent : theme.panel,
  color: active ? theme.accentText : theme.text,
});

/** A TipTap extension that binds the editor to the session's Y.XmlFragment via y-prosemirror. */
function collabExtension(session: RichDocSession): Extension {
  return Extension.create({
    name: 'novaflowCollab',
    addProseMirrorPlugins() {
      // ySyncPlugin keeps the ProseMirror doc and the Yjs Y.XmlFragment in lock-step; local edits
      // become Yjs updates (which the session commits as binary ops) and remote ops merge in without
      // resetting the selection (FR-005, FR-010, FR-012).
      return [ySyncPlugin(session.fragment())];
    },
  });
}

interface EditorPaneProps {
  session: RichDocSession;
}

function EditorPane({ session }: EditorPaneProps) {
  const collab = useMemo(() => collabExtension(session), [session]);
  const editor = useEditor({
    extensions: [
      // The supported schema (FR-002, FR-003): paragraph, h1-3, bullet/ordered lists, code block,
      // bold, italic, inline code, link. History is owned by Yjs, so disable ProseMirror's.
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        history: false,
      }),
      Link.configure({ openOnClick: false, autolink: false }),
      collab,
    ],
    editorProps: {
      attributes: { 'aria-label': 'Document body', class: 'doc-editor-surface' },
      // Paste sanitization (FR-007): coerce external HTML to the supported set before it enters the
      // document; render the sanitized model back to safe HTML and let ProseMirror parse that.
      transformPastedHTML(html) {
        return renderHtml(sanitizeHtml(html));
      },
    },
  });

  useEffect(() => {
    return () => editor?.destroy();
  }, [editor]);

  if (!editor) return null;

  const block = (name: string): boolean => editor.isActive(name);

  return (
    <div>
      <div role="toolbar" aria-label="Formatting" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <button type="button" aria-label="Bold" aria-pressed={editor.isActive('bold')} style={toolbarBtn(editor.isActive('bold'))} onClick={() => editor.chain().focus().toggleBold().run()}>B</button>
        <button type="button" aria-label="Italic" aria-pressed={editor.isActive('italic')} style={toolbarBtn(editor.isActive('italic'))} onClick={() => editor.chain().focus().toggleItalic().run()}><em>I</em></button>
        <button type="button" aria-label="Inline code" aria-pressed={editor.isActive('code')} style={toolbarBtn(editor.isActive('code'))} onClick={() => editor.chain().focus().toggleCode().run()}>{'</>'}</button>
        <button type="button" aria-label="Heading 1" aria-pressed={block('heading')} style={toolbarBtn(editor.isActive('heading', { level: 1 }))} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>H1</button>
        <button type="button" aria-label="Heading 2" style={toolbarBtn(editor.isActive('heading', { level: 2 }))} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>
        <button type="button" aria-label="Heading 3" style={toolbarBtn(editor.isActive('heading', { level: 3 }))} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>H3</button>
        <button type="button" aria-label="Bulleted list" style={toolbarBtn(editor.isActive('bulletList'))} onClick={() => editor.chain().focus().toggleBulletList().run()}>• List</button>
        <button type="button" aria-label="Numbered list" style={toolbarBtn(editor.isActive('orderedList'))} onClick={() => editor.chain().focus().toggleOrderedList().run()}>1. List</button>
        <button type="button" aria-label="Code block" style={toolbarBtn(editor.isActive('codeBlock'))} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>Code</button>
        <button
          type="button"
          aria-label="Link"
          style={toolbarBtn(editor.isActive('link'))}
          onClick={() => {
            const url = window.prompt('Link URL');
            if (url == null) return;
            if (url === '') editor.chain().focus().unsetLink().run();
            else editor.chain().focus().setLink({ href: url }).run();
          }}
        >
          Link
        </button>
      </div>
      <div style={{ ...input, width: '100%', minHeight: 280, padding: 12, lineHeight: 1.6 }}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

/**
 * Rich-text WYSIWYG document editor over the REST op endpoints (053, US1). Binds a TipTap/ProseMirror
 * editor to a `Y.XmlFragment` via y-prosemirror; local edits commit as binary Yjs ops and a poll pulls
 * remote ops and merges (converges) on the existing ~1.5 s cadence. Wrapped in an ErrorBoundary so a
 * failure renders a banner, never a blank screen (FR-023).
 */
export function DocEditor() {
  const client = useClient();
  const [docId, setDocId] = useState('');
  const [openId, setOpenId] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [session, setSession] = useState<RichDocSession | null>(null);
  const sessionRef = useRef<RichDocSession | null>(null);
  const [clientId] = useState(() => `web-${Math.random().toString(36).slice(2, 8)}`);

  const open = async (): Promise<void> => {
    setError(null);
    try {
      const s = new RichDocSession(client, docId, clientId);
      await s.load();
      s.start((e) => setError(e));
      sessionRef.current = s;
      setSession(s);
      setOpenId(docId);
    } catch (e) {
      setError(e);
    }
  };

  // Poll for remote ops and merge them (FR-009/FR-010). y-prosemirror keeps the editor selection
  // stable across the merge, so an in-progress edit is never clobbered.
  useEffect(() => {
    if (!openId) return;
    const id = setInterval(() => {
      void sessionRef.current?.pull().catch(() => {});
    }, 1500);
    return () => clearInterval(id);
  }, [openId]);

  useEffect(() => {
    return () => sessionRef.current?.stop();
  }, []);

  return (
    <div style={{ padding: 16, color: theme.text }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          aria-label="Document id"
          style={{ ...input, ...mono, flex: 1 }}
          placeholder="document id"
          value={docId}
          onChange={(e) => setDocId(e.target.value)}
        />
        <button type="button" style={button} disabled={!docId} onClick={open}>
          Open
        </button>
      </div>
      {error != null && <ErrorBanner error={error} />}
      {openId !== '' && session && (
        <div style={{ marginTop: 12 }}>
          <div style={{ color: theme.muted, fontSize: 12, marginBottom: 6 }}>editing {openId} as {clientId}</div>
          <ErrorBoundary>
            <EditorPane key={openId} session={session} />
          </ErrorBoundary>
        </div>
      )}
    </div>
  );
}
