import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useProgramCredentials } from '../lib/data/hooks';
import type { ProgramCredential } from '../lib/data/types';
import type { RootStackParamList } from '../navigation';
import { GradientBox, GRADIENTS, Icon, Screen, ScreenHeader, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Certificates'>;

const CARD_GRADIENTS = [GRADIENTS.hero, GRADIENTS.sky, GRADIENTS.green];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function issuedLabel(iso: string): string {
  if (iso.length < 7) return '';
  const month = Number(iso.slice(5, 7));
  return `${MONTHS[month - 1] ?? ''} ${iso.slice(0, 4)}`;
}

/**
 * Certificates (design import — Learn #8). Earned program credentials from `/me/program-credentials`,
 * each tappable to its program. (Per-course certificates + program titles have no API endpoint yet — a
 * documented backend gap; the serial stands in for the title.)
 */
export const CertificatesScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const credentials = useProgramCredentials();
  const items = credentials.data ?? [];

  return (
    <Screen>
      <ScreenHeader title="Certificates" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }}>
        <Text style={{ fontSize: 13, color: c.muted, marginBottom: 14 }}>
          <Text style={{ fontWeight: '700', color: c.text }}>{items.length}</Text> earned · tap to
          download or share
        </Text>

        {credentials.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
        {credentials.isError ? (
          <Text style={{ color: c.danger, fontSize: 13 }}>Couldn’t load your certificates.</Text>
        ) : null}

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {items.map((cred, i) => (
            <CredentialCard
              key={cred.id}
              cred={cred}
              index={i}
              onPress={() => navigation.navigate('ProgramDetail', { programId: cred.programId })}
            />
          ))}

          {/* Earn-next placeholder */}
          <View
            style={{
              flexBasis: '47%',
              flexGrow: 1,
              minHeight: 170,
              borderWidth: 1.5,
              borderColor: c.border,
              borderStyle: 'dashed',
              borderRadius: 14,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 9,
              padding: 20,
            }}
          >
            <View
              style={{
                width: 42,
                height: 42,
                borderRadius: 999,
                backgroundColor: c.inset,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="plus" size={20} color={c.faint} strokeWidth={2} />
            </View>
            <Text
              style={{
                fontSize: 12,
                color: c.faint,
                textAlign: 'center',
                fontWeight: '600',
                lineHeight: 17,
              }}
            >
              Finish a program to earn your next certificate
            </Text>
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
};

function CredentialCard({
  cred,
  index,
  onPress,
}: {
  cred: ProgramCredential;
  index: number;
  onPress: () => void;
}): ReactNode {
  const c = useColors('light');
  const gradient = CARD_GRADIENTS[index % CARD_GRADIENTS.length]!;
  return (
    <Pressable
      onPress={onPress}
      style={{
        flexBasis: '47%',
        flexGrow: 1,
        backgroundColor: c.surface,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 14,
        overflow: 'hidden',
      }}
    >
      <GradientBox
        colors={gradient}
        style={{ height: 96, alignItems: 'center', justifyContent: 'center', gap: 6 }}
      >
        <Icon name="award" size={28} color="#fff" strokeWidth={1.8} />
        <Text
          style={{
            fontSize: 8.5,
            fontWeight: '800',
            letterSpacing: 2,
            color: 'rgba(255,255,255,0.85)',
          }}
        >
          CERTIFICATE
        </Text>
      </GradientBox>
      <View style={{ padding: 12 }}>
        <Text
          style={{ fontSize: 12.5, fontWeight: '700', color: c.text, lineHeight: 16 }}
          numberOfLines={2}
        >
          Program credential
        </Text>
        <Text style={{ fontSize: 10.5, color: c.faint, marginTop: 4 }} numberOfLines={1}>
          {cred.serial}
          {issuedLabel(cred.issuedAt) ? ` · ${issuedLabel(cred.issuedAt)}` : ''}
        </Text>
        <View style={{ flexDirection: 'row', gap: 7, marginTop: 10 }}>
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: c.primaryWeak,
              borderRadius: 9,
              paddingVertical: 7,
            }}
          >
            <Icon name="download" size={14} color={c.primary} strokeWidth={2} />
          </View>
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: c.inset,
              borderRadius: 9,
              paddingVertical: 7,
            }}
          >
            <Icon name="share" size={14} color={c.muted} strokeWidth={2} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}
