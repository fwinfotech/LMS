import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useProgramCredentials } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'Certificates'>;

/**
 * Certificates (slice 208) — now LIVE: earned program credentials from `/me/program-credentials`, each
 * resolving its program title. Tapping a credential opens the program detail. (Per-course certificates
 * have no API endpoint yet — a documented backend gap; this shows program credentials.)
 */
export const CertificatesScreen = ({ navigation }: Props): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const credentials = useProgramCredentials();
  const items = credentials.data ?? [];

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <View
        style={{
          backgroundColor: c.successWeak,
          borderColor: c.success,
          borderWidth: 1,
          borderRadius: 16,
          padding: 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <View style={s.iconTile(c.success)}>
          <Text style={s.iconTileLabel}>★</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.success, fontSize: 14, fontWeight: '800' }}>Certificates</Text>
          <Text style={{ color: c.muted, fontSize: 12 }}>Verifiable · shareable</Text>
        </View>
      </View>

      {credentials.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {credentials.isError ? (
        <Text style={{ color: c.danger, fontSize: 13 }}>Couldn’t load your certificates.</Text>
      ) : null}

      {!credentials.isLoading && !credentials.isError && items.length === 0 ? (
        <View style={s.card}>
          <Text style={{ fontSize: 15, fontWeight: '700', color: c.text }}>
            No certificates yet
          </Text>
          <Text style={{ marginTop: 6, color: c.muted, fontSize: 13, lineHeight: 20 }}>
            Complete a program to earn a verifiable credential. It appears here for sharing.
          </Text>
        </View>
      ) : null}

      {items.map((cred) => (
        // No GET /programs/:id endpoint exists yet, so the program title isn't available — show the
        // serial + issue date (a backend gap noted in the plan). Tap opens the program progress.
        <Pressable
          key={cred.id}
          style={s.rowCard}
          onPress={() => navigation.navigate('ProgramDetail', { programId: cred.programId })}
        >
          <View style={s.iconTile(c.success)}>
            <Text style={s.iconTileLabel}>★</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>Program credential</Text>
            <Text style={s.rowSub}>
              {cred.serial}
              {cred.issuedAt.length >= 10 ? ` · ${cred.issuedAt.slice(0, 10)}` : ''}
            </Text>
          </View>
          <Text style={s.chevron}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
};
