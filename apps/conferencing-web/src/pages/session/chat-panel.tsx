import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type ChatMessageDto,
  type ChatScope,
  useChatHistory,
  useChatStaffConfig,
  useDeleteMessage,
  usePinMessage,
  usePostAnnouncement,
  usePostPrivateMessage,
  usePostRoomMessage,
  useSetChatPolicy,
  useUnpinMessage,
} from '../../hooks/use-chat';
import { apiErrorCode } from '../../lib/api-error';

const MAX_CHARS = 4000;

type Tab = 'room' | 'announcements' | 'private';

/**
 * T072–T076 — the in-room chat panel (US1–US7). Contextual room/announcement/
 * private tabs by role, a compose with inline empty/over-length validation
 * (FR-004), a pinned area, a canned/compliance picker (staff), and a moderation
 * delete affordance. Everything goes through `use-chat` over the generated client
 * (Article XIX); the server is authoritative (a 403 routes to an inline notice — the
 * client never authorizes). New messages are announced to assistive technology via
 * an ARIA live region; message scope carries a non-color cue (icon + text).
 */
export function ChatPanel({
  sessionToken,
  meetingId,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('room');
  const [draft, setDraft] = useState('');
  const [recipientIds, setRecipientIds] = useState('');
  const [error, setError] = useState<string | null>(null);

  const history = useChatHistory(sessionToken, meetingId, { enabled });
  const staff = useChatStaffConfig(sessionToken, meetingId, { enabled });
  const postRoom = usePostRoomMessage(meetingId);
  const postAnnouncement = usePostAnnouncement(meetingId);
  const postPrivate = usePostPrivateMessage(meetingId);
  const setPolicy = useSetChatPolicy(meetingId);
  const pin = usePinMessage(meetingId);
  const unpin = useUnpinMessage(meetingId);
  const remove = useDeleteMessage(meetingId);

  const canAnnounce = history.data?.canAnnounce ?? false;
  const pinnedMessageId = history.data?.pinnedMessageId ?? null;
  const messages = history.data?.messages ?? [];

  const visible = useMemo(() => {
    if (tab === 'announcements') return messages.filter((m) => m.scope === 'ANNOUNCEMENT');
    if (tab === 'private') return messages.filter((m) => m.scope === 'PRIVATE');
    return messages.filter((m) => m.scope === 'ROOM');
  }, [messages, tab]);

  const pinned = useMemo(
    () => messages.find((m) => m.id === pinnedMessageId) ?? null,
    [messages, pinnedMessageId],
  );

  function validate(body: string): boolean {
    const trimmed = body.trim();
    if (trimmed.length === 0) {
      setError(t('session.chat.compose.empty'));
      return false;
    }
    if (trimmed.length > MAX_CHARS) {
      setError(t('session.chat.compose.tooLong'));
      return false;
    }
    setError(null);
    return true;
  }

  function handleSend(): void {
    if (sessionToken === null) return;
    if (!validate(draft)) return;
    const body = draft.trim();
    const onError = (err: unknown): void => {
      const code = apiErrorCode(err);
      if (code === 'ANNOUNCE_NOT_PERMITTED') setError(t('session.chat.announceDenied'));
      else if (code === 'PRIVATE_NOT_PERMITTED') setError(t('session.chat.privateDenied'));
      else setError(code ?? 'error');
    };
    if (tab === 'announcements') {
      postAnnouncement.mutate({ sessionToken, body }, { onSuccess: () => setDraft(''), onError });
    } else if (tab === 'private') {
      const ids = recipientIds
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (ids.length === 0) {
        setError(t('session.chat.compose.empty'));
        return;
      }
      postPrivate.mutate(
        { sessionToken, recipientParticipantIds: ids, body },
        { onSuccess: () => setDraft(''), onError },
      );
    } else {
      postRoom.mutate({ sessionToken, body }, { onSuccess: () => setDraft(''), onError });
    }
  }

  function handleDelete(messageId: string): void {
    if (sessionToken === null) return;
    remove.mutate(
      { sessionToken, messageId },
      {
        onError: (err) => {
          if (apiErrorCode(err) === 'DELETE_NOT_PERMITTED')
            setError(t('session.chat.deleteDenied'));
        },
      },
    );
  }

  function handlePin(messageId: string): void {
    if (sessionToken === null) return;
    pin.mutate({ sessionToken, messageId });
  }

  return (
    <section aria-label={t('session.chat.title')} className="chat-panel">
      <h2>{t('session.chat.title')}</h2>

      {/* Pinned area */}
      <section className="chat-pinned" aria-label={t('session.chat.pinned.heading')}>
        <h3>{t('session.chat.pinned.heading')}</h3>
        {pinned !== null ? (
          <div>
            <ScopeBadge scope={pinned.scope} />
            <span>{pinned.body ?? t('session.chat.deleted')}</span>
            {canAnnounce && (
              <button
                type="button"
                onClick={() => sessionToken !== null && unpin.mutate({ sessionToken })}
              >
                {t('session.chat.pinned.unpin')}
              </button>
            )}
          </div>
        ) : (
          <p>{t('session.chat.pinned.none')}</p>
        )}
      </section>

      {/* Tabs */}
      <div role="tablist" aria-label={t('session.chat.title')}>
        {(['room', 'announcements', 'private'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {t(`session.chat.tabs.${id}`)}
          </button>
        ))}
      </div>

      {/* Host policy controls */}
      {canAnnounce && (
        <fieldset aria-label={t('session.chat.policy.heading')}>
          <legend>{t('session.chat.policy.heading')}</legend>
          <label>
            {t('session.chat.policy.announceMode')}
            <select
              value={history.data?.policy.announceMode ?? 'HOST_ONLY'}
              onChange={(e) =>
                sessionToken !== null &&
                setPolicy.mutate({
                  sessionToken,
                  announceMode: e.target.value as 'HOST_ONLY' | 'HOST_AND_ASSISTANT',
                })
              }
            >
              <option value="HOST_ONLY">{t('session.chat.policy.announceHostOnly')}</option>
              <option value="HOST_AND_ASSISTANT">
                {t('session.chat.policy.announceHostAndAssistant')}
              </option>
            </select>
          </label>
        </fieldset>
      )}

      {/* Message list — oldest→newest, with a live region for new activity */}
      <ul className="chat-messages" aria-label={t('session.chat.title')}>
        {visible.length === 0 && <li>{t('session.chat.empty')}</li>}
        {visible.map((m) => (
          <ChatMessageRow
            key={m.id}
            message={m}
            canModerate={canAnnounce}
            onDelete={() => handleDelete(m.id)}
            onPin={() => handlePin(m.id)}
          />
        ))}
      </ul>
      <div aria-live="polite" className="sr-only">
        {visible.length > 0 ? t('session.chat.liveRegion') : ''}
      </div>

      {/* Canned / compliance picker (staff) */}
      {(staff.data?.cannedMessages.length ?? 0) > 0 && (
        <div aria-label={t('session.chat.canned.heading')}>
          <h3>{t('session.chat.canned.heading')}</h3>
          {staff.data?.cannedMessages.map((c) => (
            <button key={c.id} type="button" onClick={() => setDraft(c.body)}>
              {c.label}
            </button>
          ))}
          {staff.data?.compliancePrompts.map((p) => (
            <button key={p.id} type="button" onClick={() => setDraft(p.body)}>
              {p.label}
            </button>
          ))}
        </div>
      )}

      {/* Compose */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
      >
        {tab === 'private' && (
          <label>
            {t('session.chat.private.recipients')}
            <input
              type="text"
              value={recipientIds}
              onChange={(e) => setRecipientIds(e.target.value)}
              aria-label={t('session.chat.private.recipients')}
            />
          </label>
        )}
        <label>
          {t('session.chat.compose.placeholder')}
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('session.chat.compose.placeholder')}
            aria-label={t('session.chat.compose.placeholder')}
            maxLength={MAX_CHARS + 1}
          />
        </label>
        {error !== null && (
          <p role="alert" className="chat-error">
            {error}
          </p>
        )}
        <button type="submit">
          {tab === 'announcements'
            ? t('session.chat.compose.announce')
            : tab === 'private'
              ? t('session.chat.private.send')
              : t('session.chat.compose.send')}
        </button>
      </form>
    </section>
  );
}

/** A non-color scope cue (icon glyph + text label) — WCAG 2.2 AA. */
function ScopeBadge({ scope }: { scope: ChatScope }) {
  const { t } = useTranslation();
  const glyph = scope === 'ANNOUNCEMENT' ? '📢' : scope === 'PRIVATE' ? '🔒' : '💬';
  const label =
    scope === 'ANNOUNCEMENT'
      ? t('session.chat.scope.announcement')
      : scope === 'PRIVATE'
        ? t('session.chat.scope.private')
        : t('session.chat.scope.room');
  return (
    <span className={`chat-scope chat-scope-${scope.toLowerCase()}`}>
      <span aria-hidden="true">{glyph}</span> <span>{label}</span>
    </span>
  );
}

function ChatMessageRow({
  message,
  canModerate,
  onDelete,
  onPin,
}: {
  message: ChatMessageDto;
  canModerate: boolean;
  onDelete: () => void;
  onPin: () => void;
}) {
  const { t } = useTranslation();
  const tombstoned = message.state === 'TOMBSTONED';
  return (
    <li>
      <ScopeBadge scope={message.scope} />
      <span className="chat-author">{message.author.displayName}</span>
      <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString()}</time>
      <span className="chat-body">
        {tombstoned ? <em>{t('session.chat.deleted')}</em> : message.body}
      </span>
      {!tombstoned && canModerate && (
        <span className="chat-actions">
          <button type="button" onClick={onPin}>
            {t('session.chat.pinned.pin')}
          </button>
          <button type="button" onClick={onDelete}>
            {t('session.chat.delete')}
          </button>
        </span>
      )}
    </li>
  );
}
