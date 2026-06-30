import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { useCreateTicket, useSupportTickets } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'Support'>;

/** Support tickets (slice 215): your tickets + open a new one. */
export const SupportScreen = ({ navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const tickets = useSupportTickets();
  const create = useCreateTicket();
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');

  const onCreate = (): void => {
    if (subject.trim().length === 0) return;
    create.mutate(
      { subject: subject.trim(), description: description.trim(), category: 'general' },
      {
        onSuccess: () => {
          setSubject('');
          setDescription('');
        },
      },
    );
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <View style={[s.card, { gap: 10 }]}>
        <Text style={s.rowTitle}>New ticket</Text>
        <TextInput
          style={{
            borderWidth: 1,
            borderColor: c.border,
            borderRadius: 10,
            padding: 12,
            color: c.text,
          }}
          placeholder="Subject"
          placeholderTextColor={c.muted}
          value={subject}
          onChangeText={setSubject}
        />
        <TextInput
          style={{
            borderWidth: 1,
            borderColor: c.border,
            borderRadius: 10,
            padding: 12,
            color: c.text,
          }}
          placeholder="Describe your issue"
          placeholderTextColor={c.muted}
          value={description}
          onChangeText={setDescription}
          multiline
        />
        <Pressable
          style={[s.buttonPrimary, subject.trim().length === 0 ? { opacity: 0.5 } : null]}
          disabled={subject.trim().length === 0 || create.isPending}
          onPress={onCreate}
        >
          <Text style={s.buttonPrimaryLabel}>{create.isPending ? 'Opening…' : 'Open ticket'}</Text>
        </Pressable>
      </View>

      <Text style={s.sectionTitle}>My tickets</Text>
      {tickets.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {!tickets.isLoading && (tickets.data ?? []).length === 0 ? (
        <Text style={s.rowSub}>No tickets yet.</Text>
      ) : null}
      {(tickets.data ?? []).map((t) => (
        <Pressable
          key={t.id}
          style={s.rowCard}
          onPress={() => navigation.navigate('TicketDetail', { ticketId: t.id })}
        >
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{t.subject}</Text>
            <Text style={s.rowSub}>{t.status}</Text>
          </View>
          <Text style={s.chevron}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
};
