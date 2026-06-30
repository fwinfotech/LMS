import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MeetingsStackParamList } from '../navigation';
import {
  Avatar,
  Badge,
  Card,
  Icon,
  PrimaryButton,
  Screen,
  ScreenHeader,
  SectionTitle,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<MeetingsStackParamList, 'MeetingDetail'>;

const AGENDA = [
  'Review accessibility audit findings',
  'Walk through new color tokens',
  'Assign next-sprint tasks',
];
const PARTICIPANTS = [
  { id: 'M', color: '#0ea5e9' },
  { id: 'K', color: '#15a34a' },
  { id: 'T', color: '#d97706' },
  { id: 'A', color: '#4f46e5' },
];

/** Meeting details (design import — Meetings #18): agenda, participants, join link, and the join CTA. */
export const MeetingDetailScreen = ({ route, navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const { meetingId, title } = route.params;

  return (
    <Screen>
      <ScreenHeader title="Meeting details" onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 90,
          gap: 15,
        }}
      >
        <View>
          <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.3, color: c.text }}>
            {title}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <Icon name="clock" size={17} color={c.primary} strokeWidth={1.9} />
            <Text style={{ fontSize: 13.5, color: c.muted, fontWeight: '600' }}>
              Today · 2:30 – 3:00 PM
            </Text>
          </View>
        </View>

        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <Avatar label="M" color="#0ea5e9" size={42} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: c.text }}>Maya Iyer</Text>
            <Text style={{ fontSize: 12, color: c.muted }}>Host</Text>
          </View>
          <Badge label="Room open" tone="success" />
        </Card>

        <View>
          <SectionTitle style={{ marginBottom: 9 }}>Agenda</SectionTitle>
          <View style={{ gap: 8 }}>
            {AGENDA.map((item, i) => (
              <View key={item} style={{ flexDirection: 'row', gap: 9 }}>
                <Text style={{ color: c.primary, fontWeight: '800', fontSize: 13.5 }}>
                  {i + 1}.
                </Text>
                <Text style={{ fontSize: 13.5, color: c.muted, flex: 1 }}>{item}</Text>
              </View>
            ))}
          </View>
        </View>

        <View>
          <SectionTitle style={{ marginBottom: 9 }}>
            Participants <Text style={{ color: c.faint, fontWeight: '600' }}>· 6</Text>
          </SectionTitle>
          <View style={{ flexDirection: 'row' }}>
            {PARTICIPANTS.map((p, i) => (
              <View
                key={p.id}
                style={{
                  marginLeft: i === 0 ? 0 : -10,
                  borderRadius: 999,
                  borderWidth: 2,
                  borderColor: c.bg,
                }}
              >
                <Avatar label={p.id} color={p.color} size={36} rounded={false} />
              </View>
            ))}
            <View
              style={{
                marginLeft: -10,
                borderRadius: 999,
                borderWidth: 2,
                borderColor: c.bg,
                width: 36,
                height: 36,
                backgroundColor: c.inset,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: c.muted }}>+2</Text>
            </View>
          </View>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            backgroundColor: c.inset,
            borderRadius: 11,
            paddingVertical: 12,
            paddingHorizontal: 14,
          }}
        >
          <Icon name="link" size={17} color={c.muted} strokeWidth={1.9} />
          <Text style={{ fontSize: 12.5, color: c.muted, flex: 1 }} numberOfLines={1}>
            lumen.io/d/{meetingId}
          </Text>
          <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.primary }}>Copy</Text>
        </View>
      </ScrollView>

      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          paddingHorizontal: 20,
          paddingTop: 14,
          paddingBottom: insets.bottom + 14,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
        }}
      >
        <PrimaryButton
          label="Join meeting"
          icon="video"
          onPress={() => navigation.navigate('Prejoin', { meetingId, title })}
        />
      </View>
    </Screen>
  );
};
