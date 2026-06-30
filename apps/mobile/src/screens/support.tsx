import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { useCreateTicket, useSupportTickets } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import {
  Badge,
  Card,
  Field,
  Icon,
  PrimaryButton,
  Screen,
  ScreenHeader,
  SectionTitle,
  TextField,
  type Tone,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Support'>;

const statusTone = (status: string): Tone => {
  const s = status.toLowerCase();
  if (s.includes('open') || s.includes('progress')) return 'warn';
  if (s.includes('resolved') || s.includes('closed')) return 'success';
  return 'neutral';
};

/** Support tickets (design import). Your tickets + open a new one. Wired to `useSupportTickets`/`useCreateTicket`. */
export const SupportScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const tickets = useSupportTickets();
  const create = useCreateTicket();
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const items = tickets.data ?? [];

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
    <Screen>
      <ScreenHeader title="Support" onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 14 }}
        keyboardShouldPersistTaps="handled"
      >
        <Card style={{ gap: 12 }}>
          <Text style={{ fontSize: 15, fontWeight: '800', color: c.text }}>New ticket</Text>
          <Field label="Subject">
            <TextField
              value={subject}
              onChangeText={setSubject}
              placeholder="What do you need help with?"
            />
          </Field>
          <Field label="Description">
            <TextField
              value={description}
              onChangeText={setDescription}
              placeholder="Describe your issue"
              multiline
              style={{ minHeight: 70, alignItems: 'flex-start' }}
            />
          </Field>
          <PrimaryButton
            label={create.isPending ? 'Opening…' : 'Open ticket'}
            onPress={onCreate}
            disabled={subject.trim().length === 0 || create.isPending}
          />
        </Card>

        <SectionTitle>My tickets</SectionTitle>
        {tickets.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
        {!tickets.isLoading && items.length === 0 ? (
          <Text style={{ color: c.faint, fontSize: 13 }}>No tickets yet.</Text>
        ) : null}
        {items.map((t) => (
          <Card
            key={t.id}
            onPress={() => navigation.navigate('TicketDetail', { ticketId: t.id })}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }} numberOfLines={1}>
                {t.subject}
              </Text>
              <View style={{ marginTop: 6 }}>
                <Badge label={t.status} tone={statusTone(t.status)} />
              </View>
            </View>
            <Icon name="chevron-right" size={18} color={c.faint} strokeWidth={2} />
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
};
