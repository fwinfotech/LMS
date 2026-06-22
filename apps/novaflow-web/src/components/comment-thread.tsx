import type { Comment } from '@repo/novaflow-api-client';
import { useMemo, useState } from 'react';

import {
  useComments,
  useCreateComment,
  useDeleteComment,
  useEditComment,
} from '../hooks/use-comments';
import { useSession } from '../lib/runtime-context';
import { button, input, theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

interface ThreadNode {
  comment: Comment;
  children: ThreadNode[];
}

/** Build the reply tree from a flat, chronological comment list (parentId links). */
function buildTree(nodeId: string, comments: readonly Comment[]): ThreadNode[] {
  const byParent = new Map<string, Comment[]>();
  for (const c of comments) {
    const key = c.parentId ?? nodeId;
    const list = byParent.get(key) ?? [];
    list.push(c);
    byParent.set(key, list);
  }
  const build = (parent: string): ThreadNode[] =>
    (byParent.get(parent) ?? []).map((comment) => ({ comment, children: build(comment.id) }));
  return build(nodeId);
}

/**
 * Threaded comments on a node (050 US1). Renders the thread, supports post / reply / edit / delete, and
 * surfaces every failure in an inline banner — never a blank screen (Art. IX). Edit/delete affordances
 * show only for the author (client-side affordance; the server is the sole authority).
 */
export function CommentThread({ nodeId }: { nodeId: string }) {
  const me = useSession((s) => s.auth?.accountId ?? null);
  const list = useComments(nodeId);
  const create = useCreateComment(nodeId);
  const [body, setBody] = useState('');

  const tree = useMemo(() => buildTree(nodeId, list.data ?? []), [nodeId, list.data]);

  if (list.isLoading) return <Loading label="Loading comments…" />;
  if (list.error) return <ErrorBanner error={list.error} />;

  const submit = () => {
    const text = body.trim();
    if (text === '') return;
    create.mutate({ body: text }, { onSuccess: () => setBody('') });
  };

  return (
    <div data-testid="comment-thread">
      {tree.length === 0 ? (
        <Empty label="No comments yet" />
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {tree.map((n) => (
            <CommentNode key={n.comment.id} node={n} nodeId={nodeId} me={me} depth={0} />
          ))}
        </ul>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input
          aria-label="New comment"
          style={{ ...input, flex: 1 }}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write a comment… (@mention a teammate)"
        />
        <button type="button" style={button} disabled={create.isPending || body.trim() === ''} onClick={submit}>
          Comment
        </button>
      </div>
      {create.error != null && <ErrorBanner error={create.error} />}
    </div>
  );
}

function CommentNode({
  node,
  nodeId,
  me,
  depth,
}: {
  node: ThreadNode;
  nodeId: string;
  me: string | null;
  depth: number;
}) {
  const { comment } = node;
  const edit = useEditComment(nodeId);
  const del = useDeleteComment(nodeId);
  const create = useCreateComment(nodeId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState('');
  const isAuthor = me != null && comment.authorId === me;

  return (
    <li style={{ marginLeft: depth * 16 }}>
      <div style={{ border: `1px solid ${theme.border}`, borderRadius: 6, padding: 8 }}>
        <div style={{ ...mono, color: theme.muted }}>
          {comment.authorId ?? 'unknown'} · {comment.created}
          {comment.resolved ? ' · resolved' : ''}
        </div>
        {editing ? (
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <input aria-label="Edit comment" style={{ ...input, flex: 1 }} value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button
              type="button"
              style={button}
              disabled={edit.isPending}
              onClick={() => edit.mutate({ commentId: comment.id, body: draft }, { onSuccess: () => setEditing(false) })}
            >
              Save
            </button>
          </div>
        ) : (
          <div style={{ color: theme.text, fontSize: 13, marginTop: 4 }}>{comment.body}</div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          <button type="button" style={{ ...input, cursor: 'pointer' }} onClick={() => setReplying((r) => !r)}>
            Reply
          </button>
          {isAuthor && (
            <button type="button" style={{ ...input, cursor: 'pointer' }} onClick={() => setEditing((e) => !e)}>
              Edit
            </button>
          )}
          {isAuthor && (
            <button
              type="button"
              aria-label="Delete comment"
              style={{ ...input, cursor: 'pointer', color: theme.danger }}
              disabled={del.isPending}
              onClick={() => del.mutate(comment.id)}
            >
              Delete
            </button>
          )}
        </div>
        {replying && (
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <input aria-label="Reply" style={{ ...input, flex: 1 }} value={reply} onChange={(e) => setReply(e.target.value)} />
            <button
              type="button"
              style={button}
              disabled={create.isPending || reply.trim() === ''}
              onClick={() =>
                create.mutate(
                  { body: reply.trim(), parentId: comment.id },
                  { onSuccess: () => { setReply(''); setReplying(false); } },
                )
              }
            >
              Send
            </button>
          </div>
        )}
        {edit.error != null && <ErrorBanner error={edit.error} />}
        {del.error != null && <ErrorBanner error={del.error} />}
        {create.error != null && <ErrorBanner error={create.error} />}
      </div>
      {node.children.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {node.children.map((child) => (
            <CommentNode key={child.comment.id} node={child} nodeId={nodeId} me={me} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}
