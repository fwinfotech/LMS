import { nativeStyles, nativeTheme } from '@repo/ui-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Switch, Text, View } from 'react-native';

import { useLocales, usePreferences, useUpdatePreferences } from '../lib/data/hooks';

/**
 * Preferences (slice 210): language picker (from /locales) + notification channel toggles, persisted
 * via PUT /me/preferences (optimistic refetch on success).
 */
export const PreferencesScreen = (): ReactNode => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  const prefs = usePreferences();
  const locales = useLocales();
  const update = useUpdatePreferences();
  const p = prefs.data;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      {prefs.isLoading ? <ActivityIndicator style={{ marginVertical: 12 }} /> : null}

      <Text style={s.sectionTitle}>Language</Text>
      {(locales.data ?? []).map((locale) => {
        const selected = p?.locale === locale.code;
        return (
          <Pressable
            key={locale.code}
            style={s.rowCard}
            onPress={() => update.mutate({ locale: locale.code })}
          >
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle}>{locale.name}</Text>
            </View>
            {selected ? <Text style={{ color: c.success, fontSize: 16 }}>✓</Text> : null}
          </Pressable>
        );
      })}

      <Text style={s.sectionTitle}>Notifications</Text>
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
      />
    </ScrollView>
  );
};

function ToggleRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (next: boolean) => void;
}): ReactNode {
  const s = nativeStyles('light');
  return (
    <View style={s.rowCard}>
      <Text style={[s.rowTitle, { flex: 1 }]}>{label}</Text>
      <Switch value={value} onValueChange={onChange} />
    </View>
  );
}
