import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { useLocales, usePreferences, useUpdatePreferences } from '../lib/data/hooks';
import type { RootStackParamList } from '../navigation';
import { Card, Icon, Screen, ScreenHeader, SectionTitle, Toggle, useColors } from '../ui';

type Props = NativeStackScreenProps<RootStackParamList, 'Preferences'>;

/**
 * Preferences (design import). Language picker (from /locales) + notification channel toggles, persisted
 * via PUT /me/preferences (optimistic refetch on success). Wired to `usePreferences`/`useUpdatePreferences`.
 */
export const PreferencesScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const prefs = usePreferences();
  const locales = useLocales();
  const update = useUpdatePreferences();
  const p = prefs.data;
  const localeList = locales.data ?? [];

  return (
    <Screen>
      <ScreenHeader title="Preferences" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 14 }}>
        {prefs.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

        <SectionTitle>Language</SectionTitle>
        <Card style={{ paddingVertical: 2, paddingHorizontal: 14 }}>
          {localeList.map((locale, i) => {
            const selected = p?.locale === locale.code;
            return (
              <Pressable
                key={locale.code}
                onPress={() => update.mutate({ locale: locale.code })}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 14,
                  borderBottomWidth: i === localeList.length - 1 ? 0 : 1,
                  borderBottomColor: c.border,
                }}
              >
                <Text style={{ flex: 1, fontSize: 15, fontWeight: '600', color: c.text }}>
                  {locale.name}
                </Text>
                {selected ? (
                  <Icon name="check" size={18} color={c.success} strokeWidth={2.6} />
                ) : null}
              </Pressable>
            );
          })}
        </Card>

        <SectionTitle>Notifications</SectionTitle>
        <Card style={{ paddingVertical: 2, paddingHorizontal: 14 }}>
          <ToggleRow
            label="Email"
            value={p?.notifications.email ?? false}
            onChange={(v) => update.mutate({ notifyEmail: v })}
          />
          <ToggleRow
            label="Push"
            value={p?.notifications.push ?? false}
            onChange={(v) => update.mutate({ notifyPush: v })}
          />
          <ToggleRow
            label="In-app"
            value={p?.notifications.inApp ?? false}
            onChange={(v) => update.mutate({ notifyInApp: v })}
            last
          />
        </Card>
      </ScrollView>
    </Screen>
  );
};

function ToggleRow({
  label,
  value,
  onChange,
  last = false,
}: {
  label: string;
  value: boolean;
  onChange: (next: boolean) => void;
  last?: boolean;
}): ReactNode {
  const c = useColors('light');
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 13,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: c.border,
      }}
    >
      <Text style={{ flex: 1, fontSize: 15, fontWeight: '700', color: c.text }}>{label}</Text>
      <Toggle value={value} onValueChange={onChange} />
    </View>
  );
}
