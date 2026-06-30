import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useReplyTicket, useTicket } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Avatar, Badge, Icon, Screen, ScreenHeader, type Tone, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'TicketDetail'>;

const statusTone = (status: string): Tone => {
  const s = status.toLowerCase();
  if (s.includes('open') || s.includes('progress')) return 'warn';
  if (s.includes('resolved') || s.includes('closed')) return 'success';
  return 'neutral';
};

/** A support ticket thread (design import): the ticket + its replies + a reply box. Wired to `useTicket`. */
export const TicketDetailScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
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
    <Screen edges={['top']}>
      <ScreenHeader
        title="Ticket"
        onBack={() => navigation.goBack()}
        style={{ borderBottomWidth: 1, borderBottomColor: c.border }}
      />

      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        {ticket.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

        {detail !== null && detail !== undefined ? (
          <>
            <View>
              <Badge label={detail.ticket.status} tone={statusTone(detail.ticket.status)} />
              <Text
                style={{
                  fontSize: 19,
                  fontWeight: '700',
                  lineHeight: 25,
                  color: c.text,
                  marginTop: 10,
                }}
              >
                {detail.ticket.subject}
              </Text>
            </View>
            <View style={{ height: 1, backgroundColor: c.border }} />

            {detail.replies.map((r) => {
              const staff = r.authorRole === 'staff';
              return (
                <View key={r.id} style={{ flexDirection: 'row', gap: 11 }}>
                  <Avatar
                    label={staff ? 'S' : 'U'}
                    color={staff ? c.primary : c.accent}
                    size={32}
                    style={{ borderRadius: 10 }}
                  />
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: c.surface,
                      borderColor: staff ? c.primary : c.border,
                      borderWidth: 1,
                      borderRadius: 13,
                      padding: 12,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: c.text }}>
                        {staff ? 'Support' : 'You'}
                      </Text>
                      {staff ? <Badge label="STAFF" tone="primary" /> : null}
                    </View>
                    <Text style={{ fontSize: 13, color: c.muted, lineHeight: 19, marginTop: 6 }}>
                      {r.body}
                    </Text>
                  </View>
                </View>
              );
            })}
          </>
        ) : null}
      </ScrollView>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: insets.bottom + 12,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
        }}
      >
        <TextInput
          style={{
            flex: 1,
            backgroundColor: c.inset,
            borderRadius: 999,
            paddingHorizontal: 16,
            paddingVertical: 11,
            fontSize: 13.5,
            color: c.text,
          }}
          placeholder="Write a reply…"
          placeholderTextColor={c.faint}
          value={draft}
          onChangeText={setDraft}
          multiline
        />
        <Pressable
          onPress={onReply}
          disabled={draft.trim().length === 0 || reply.isPending}
          style={{
            width: 42,
            height: 42,
            borderRadius: 999,
            backgroundColor: c.primary,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: draft.trim().length === 0 ? 0.5 : 1,
          }}
        >
          <Icon name="send" size={19} color="#fff" strokeWidth={2} />
        </Pressable>
      </View>
    </Screen>
  );
};
