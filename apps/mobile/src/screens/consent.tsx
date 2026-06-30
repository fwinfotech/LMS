import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';

import { useConsents, useSetConsent } from '../lib/data/hooks';

/** Consent (slice 215): the purpose catalogue with the learner's grant status; toggle to grant/withdraw. */
export const ConsentScreen = (): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const consents = useConsents();
  const setConsent = useSetConsent();

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <Text style={s.sectionTitle}>Privacy & consent</Text>
      {consents.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}
      {!consents.isLoading && (consents.data ?? []).length === 0 ? (
        <Text style={s.rowSub}>No consent purposes.</Text>
      ) : null}

      {(consents.data ?? []).map((consent) => (
        <View key={consent.purpose} style={s.rowCard}>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>{consent.name || consent.purpose}</Text>
            {consent.since !== null && consent.since.length >= 10 ? (
              <Text style={s.rowSub}>since {consent.since.slice(0, 10)}</Text>
            ) : null}
          </View>
          <Switch
            value={consent.granted}
            onValueChange={(granted) => setConsent.mutate({ purpose: consent.purpose, granted })}
          />
        </View>
      ))}
      <Text style={{ color: c.muted, fontSize: 12 }}>
        You can withdraw consent at any time. Some features may stop working when their consent is
        withdrawn.
      </Text>
    </ScrollView>
  );
};
