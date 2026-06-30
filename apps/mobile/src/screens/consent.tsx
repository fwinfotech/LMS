import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { useConsents, useSetConsent } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import {
  Badge,
  Card,
  IconTile,
  PrimaryButton,
  Screen,
  ScreenHeader,
  Toggle,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Consent'>;

/**
 * Consent / Privacy (design import — Auth #2). The purpose catalogue with the learner's grant status;
 * toggle to grant/withdraw — wired to the real `useConsents` / `useSetConsent`. A static, always-on
 * "Essential data" row mirrors the design's required tier (account + security can't be withdrawn).
 */
export const ConsentScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const consents = useConsents();
  const setConsent = useSetConsent();
  const purposes = consents.data ?? [];

  return (
    <Screen>
      <ScreenHeader title="Privacy & consent" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 16 }}>
        <IconTile
          name="shield-check"
          bg={c.primaryWeak}
          color={c.primary}
          tile={48}
          iconSize={26}
        />
        <View>
          <Text style={{ fontSize: 24, fontWeight: '700', letterSpacing: -0.3, color: c.text }}>
            Your privacy, your control
          </Text>
          <Text style={{ fontSize: 13.5, color: c.muted, lineHeight: 20, marginTop: 8 }}>
            We use your data to personalize learning and keep your account secure. Choose what
            you're comfortable sharing — you can change this anytime in Settings.
          </Text>
        </View>

        <Card style={{ paddingVertical: 4, paddingHorizontal: 16 }}>
          {/* Always-on essential tier (design's REQUIRED row) */}
          <Row last={purposes.length === 0}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}>
                  Essential data
                </Text>
                <Badge label="REQUIRED" tone="neutral" />
              </View>
              <Text style={{ fontSize: 12.5, color: c.muted, marginTop: 3, lineHeight: 18 }}>
                Account, progress and security. Always on.
              </Text>
            </View>
            <Toggle value disabled />
          </Row>

          {consents.isLoading ? <ActivityIndicator style={{ marginVertical: 14 }} /> : null}

          {purposes.map((consent, i) => (
            <Row key={consent.purpose} last={i === purposes.length - 1}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}>
                  {consent.name || consent.purpose}
                </Text>
                <Text style={{ fontSize: 12.5, color: c.muted, marginTop: 3, lineHeight: 18 }}>
                  {consent.granted
                    ? consent.since !== null && consent.since.length >= 10
                      ? `Granted since ${consent.since.slice(0, 10)}`
                      : 'Granted'
                    : 'Not shared'}
                </Text>
              </View>
              <Toggle
                value={consent.granted}
                onValueChange={(granted) =>
                  setConsent.mutate({ purpose: consent.purpose, granted })
                }
              />
            </Row>
          ))}
        </Card>

        <View style={{ gap: 10 }}>
          <PrimaryButton label="Accept & continue" onPress={() => navigation.goBack()} />
          <Text style={{ textAlign: 'center', fontSize: 12.5, color: c.faint }}>
            You can withdraw consent at any time. Read the full{' '}
            <Text style={{ color: c.primary, fontWeight: '700' }}>Privacy Policy</Text>.
          </Text>
        </View>
      </ScrollView>
    </Screen>
  );
};

/** A consent toggle row with the design's divider rhythm. */
function Row({ children, last }: { children: ReactNode; last: boolean }): ReactNode {
  const c = useColors('light');
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 14,
        paddingVertical: 15,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: c.border,
      }}
    >
      {children}
    </View>
  );
}
