import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../../lib/api-error';
import {
  useChatHistory,
  useChatStaffConfig,
  useDeleteMessage,
  usePinMessage,
  usePostAnnouncement,
  usePostPrivateMessage,
  usePostRoomMessage,
  useUnpinMessage,
  type ChatMessageDto,
  type ChatScope,
} from '../../hooks/use-chat';

const MAX_CHARS = 4000;

type Tab = 'room' | 'announcements' | 'private';

const TAB_LABEL = {
  room: 'session.chat.tabs.room',
  announcements: 'session.chat.tabs.announcements',
  private: 'session.chat.tabs.private',
} as const;

/**
 * Feature 006 (US1–US7) — the in-session chat panel. Contextual room/announcement/
 * private tabs by role, a compose with inline empty/over-length validation, a
 * pinned area, a canned/compliance picker (staff), and a moderation delete
 * affordance. Everything goes through `use-chat` over the generated client
 * (Article XIX); the server is authoritative (a 403 routes to an inline notice —
 * the client never authorizes). New messages are announced via a polite live
 * region; message scope carries a non-color cue (glyph + text). The realtime push
 * is the mockable session socket; the REST history is the fallback. Mirrors
 * apps/web's ChatPanel.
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
  const pin = usePinMessage(meetingId);
  const unpin = useUnpinMessage(meetingId);
  const remove = useDeleteMessage(meetingId);

  const canAnnounce = history.data?.canAnnounce ?? false;
  const pinnedMessageId = history.data?.pinnedMessageId ?? null;
  const messages = useMemo(
    () => history.data?.messages ?? [],
    [history.data?.messages],
  );

  const visible = useMemo(() => {
    if (tab === 'announcements')
      return messages.filter((m) => m.scope === 'ANNOUNCEMENT');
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
      if (code === 'ANNOUNCE_NOT_PERMITTED')
        setError(t('session.chat.announceDenied'));
      else if (code === 'PRIVATE_NOT_PERMITTED')
        setError(t('session.chat.privateDenied'));
      else setError(t('session.chat.sendFailed'));
    };
    if (tab === 'announcements') {
      postAnnouncement.mutate(
        { sessionToken, body },
        { onSuccess: () => setDraft(''), onError },
      );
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
      postRoom.mutate(
        { sessionToken, body },
        { onSuccess: () => setDraft(''), onError },
      );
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

  const sendLabel =
    tab === 'announcements'
      ? t('session.chat.compose.announce')
      : tab === 'private'
        ? t('session.chat.private.send')
        : t('session.chat.compose.send');

  return (
    <View style={styles.section} accessibilityLabel={t('session.chat.title')}>
      <Text style={styles.heading} accessibilityRole="header">
        {t('session.chat.title')}
      </Text>

      {/* Pinned area */}
      <View style={styles.pinned}>
        <Text style={styles.subHeading} accessibilityRole="header">
          {t('session.chat.pinned.heading')}
        </Text>
        {pinned !== null ? (
          <View style={styles.pinnedRow}>
            <ScopeBadge scope={pinned.scope} />
            <Text style={styles.messageBody}>
              {pinned.body ?? t('session.chat.deleted')}
            </Text>
            {canAnnounce ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  sessionToken !== null && unpin.mutate({ sessionToken })
                }
              >
                <Text style={styles.linkText}>
                  {t('session.chat.pinned.unpin')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <Text style={styles.muted}>{t('session.chat.pinned.none')}</Text>
        )}
      </View>

      {/* Tabs */}
      <View style={styles.tabRow} accessibilityRole="tablist">
        {(['room', 'announcements', 'private'] as const).map((id) => {
          const selected = tab === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={[styles.tab, selected ? styles.tabSelected : null]}
              onPress={() => setTab(id)}
            >
              <Text style={selected ? styles.tabTextSelected : styles.tabText}>
                {t(TAB_LABEL[id])}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Message list — oldest→newest, with a live region for new activity */}
      <View style={styles.messageList}>
        {visible.length === 0 ? (
          <Text style={styles.muted}>{t('session.chat.empty')}</Text>
        ) : (
          visible.map((m) => (
            <ChatMessageRow
              key={m.id}
              message={m}
              canModerate={canAnnounce}
              onDelete={() => handleDelete(m.id)}
              onPin={() => handlePin(m.id)}
            />
          ))
        )}
      </View>
      <Text
        accessibilityLiveRegion="polite"
        accessibilityRole="text"
        style={styles.srOnly}
      >
        {visible.length > 0 ? t('session.chat.liveRegion') : ''}
      </Text>

      {/* Canned / compliance picker (staff) */}
      {(staff.data?.cannedMessages.length ?? 0) > 0 ? (
        <View style={styles.cannedBlock}>
          <Text style={styles.subHeading} accessibilityRole="header">
            {t('session.chat.canned.heading')}
          </Text>
          <View style={styles.cannedRow}>
            {staff.data?.cannedMessages.map((c) => (
              <Pressable
                key={c.id}
                style={styles.chip}
                accessibilityRole="button"
                onPress={() => setDraft(c.body)}
              >
                <Text style={styles.chipText}>{c.label}</Text>
              </Pressable>
            ))}
            {staff.data?.compliancePrompts.map((p) => (
              <Pressable
                key={p.id}
                style={styles.chip}
                accessibilityRole="button"
                onPress={() => setDraft(p.body)}
              >
                <Text style={styles.chipText}>{p.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {/* Compose */}
      {tab === 'private' ? (
        <View>
          <Text style={styles.label}>{t('session.chat.private.recipients')}</Text>
          <TextInput
            style={styles.input}
            value={recipientIds}
            onChangeText={setRecipientIds}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={t('session.chat.private.recipients')}
          />
        </View>
      ) : null}
      <Text style={styles.label}>{t('session.chat.compose.placeholder')}</Text>
      <TextInput
        style={styles.textarea}
        value={draft}
        onChangeText={setDraft}
        multiline
        maxLength={MAX_CHARS + 1}
        placeholder={t('session.chat.compose.placeholder')}
        accessibilityLabel={t('session.chat.compose.placeholder')}
      />
      {error !== null ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Pressable
        style={styles.button}
        accessibilityRole="button"
        onPress={handleSend}
      >
        <Text style={styles.buttonText}>{sendLabel}</Text>
      </Pressable>
    </View>
  );
}

/** A non-color scope cue (glyph + text label). */
function ScopeBadge({ scope }: { scope: ChatScope }) {
  const { t } = useTranslation();
  const glyph =
    scope === 'ANNOUNCEMENT' ? '📢' : scope === 'PRIVATE' ? '🔒' : '💬';
  const label =
    scope === 'ANNOUNCEMENT'
      ? t('session.chat.scope.announcement')
      : scope === 'PRIVATE'
        ? t('session.chat.scope.private')
        : t('session.chat.scope.room');
  return (
    <Text style={styles.badge} accessibilityLabel={label}>
      <Text accessibilityElementsHidden>{glyph + ' '}</Text>
      {label}
    </Text>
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
    <View style={styles.messageRow}>
      <ScopeBadge scope={message.scope} />
      <Text style={styles.author}>{message.author.displayName}</Text>
      <Text style={styles.messageBody}>
        {tombstoned ? t('session.chat.deleted') : message.body}
      </Text>
      {!tombstoned && canModerate ? (
        <View style={styles.messageActions}>
          <Pressable accessibilityRole="button" onPress={onPin}>
            <Text style={styles.linkText}>{t('session.chat.pinned.pin')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onDelete}>
            <Text style={styles.linkText}>{t('session.chat.delete')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingTop: 12,
    gap: 8,
  },
  heading: {
    fontSize: 16,
    fontWeight: '600',
  },
  subHeading: {
    fontSize: 14,
    fontWeight: '600',
  },
  pinned: {
    gap: 4,
  },
  pinnedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 6,
  },
  tab: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  tabSelected: {
    backgroundColor: '#1f6feb',
  },
  tabText: {
    color: '#1f6feb',
    fontSize: 13,
  },
  tabTextSelected: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  messageList: {
    gap: 8,
  },
  messageRow: {
    gap: 2,
  },
  messageActions: {
    flexDirection: 'row',
    gap: 12,
  },
  author: {
    fontSize: 13,
    fontWeight: '600',
  },
  messageBody: {
    fontSize: 14,
    flexShrink: 1,
  },
  badge: {
    fontSize: 12,
    fontWeight: '600',
    color: '#444',
  },
  muted: {
    fontSize: 14,
    color: '#666',
  },
  cannedBlock: {
    gap: 6,
  },
  cannedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  chipText: {
    color: '#1f6feb',
    fontSize: 13,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    color: '#444',
  },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
  },
  textarea: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
    minHeight: 60,
    textAlignVertical: 'top',
  },
  linkText: {
    color: '#1f6feb',
    fontSize: 13,
    fontWeight: '600',
  },
  button: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  error: {
    color: '#b00020',
    fontSize: 14,
  },
  srOnly: {
    height: 0,
    width: 0,
    overflow: 'hidden',
  },
});
