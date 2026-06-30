import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { useReplyTicket, useTicket } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'TicketDetail'>;

/** A support ticket thread (slice 215): the ticket + its replies + a reply box. */
export const TicketDetailScreen = ({ route }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const { ticketId } = route.params;
  const ticket = useTicket(ticketId);
  const reply = useReplyTicket();
  const [draft, setDraft] = useState('');
  const detail = ticket.data;

  const onReply = (): void => {
    if (draft.trim().length === 0) return;
    reply.mutate({ ticketId, body: draft.trim() }, { onSuccess: () => setDraft('') });
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 12 }}>
      {ticket.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

      {detail !== null && detail !== undefined ? (
        <>
          <View style={s.heroCard}>
            <Text style={s.heroEyebrow}>{detail.ticket.status.toUpperCase()}</Text>
            <Text style={s.heroTitle}>{detail.ticket.subject}</Text>
          </View>

          {detail.replies.map((r) => (
            <View
              key={r.id}
              style={[
                s.card,
                r.authorRole === 'staff' ? { borderColor: c.primary, borderWidth: 1 } : null,
              ]}
            >
              <Text style={s.rowSub}>{r.authorRole}</Text>
              <Text style={{ color: c.text, fontSize: 14, marginTop: 4 }}>{r.body}</Text>
            </View>
          ))}

          <View style={[s.card, { gap: 10 }]}>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: c.border,
                borderRadius: 10,
                padding: 12,
                color: c.text,
              }}
              placeholder="Write a reply…"
              placeholderTextColor={c.muted}
              value={draft}
              onChangeText={setDraft}
              multiline
            />
            <Pressable
              style={[s.buttonPrimary, draft.trim().length === 0 ? { opacity: 0.5 } : null]}
              disabled={draft.trim().length === 0 || reply.isPending}
              onPress={onReply}
            >
              <Text style={s.buttonPrimaryLabel}>{reply.isPending ? 'Sending…' : 'Reply'}</Text>
            </Pressable>
          </View>
        </>
      ) : null}
    </ScrollView>
  );
};
