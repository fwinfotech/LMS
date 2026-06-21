import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useOrgContext } from '../../context/auth-context';
import { useReminderLeadTimes } from '../../hooks/use-notifications';
import { ApiErrorText } from '../../components/api-error-text';

/**
 * Feature 016 — the reminder-preferences display (US3). Shows the EFFECTIVE org
 * reminder lead-times (the offsets that will fire before a session), their source
 * (org-set vs the vertical default), the vertical default, and the allowed bounds.
 * Read-only on mobile — editing lead-times is an Owner/Admin privileged write that
 * stays on the admin surface (a clear note says so). Mirrors apps/admin's lead-time
 * read. Source/state conveyed by explicit TEXT (never color-only).
 */
export function NotificationPreferencesScreen() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const leadTimes = useReminderLeadTimes(orgId, { enabled: orgId !== null });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('notifications.preferences.title')}
        </Text>
        <Text accessibilityRole="text">
          {t('notifications.list.signinFirst')}
        </Text>
      </View>
    );
  }

  const data = leadTimes.data;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('notifications.preferences.title')}
      </Text>
      <Text style={styles.intro}>{t('notifications.preferences.intro')}</Text>

      {leadTimes.isPending ? (
        <Text accessibilityRole="text">
          {t('notifications.preferences.loading')}
        </Text>
      ) : null}
      <ApiErrorText error={leadTimes.error} />

      {data !== undefined ? (
        <View style={styles.section}>
          <Text style={styles.label}>
            {t('notifications.preferences.leadTimesLabel')}
          </Text>
          {data.offsetsMinutes.length === 0 ? (
            <Text accessibilityRole="text">
              {t('notifications.preferences.none')}
            </Text>
          ) : (
            data.offsetsMinutes.map((offset) => (
              <Text key={offset} style={styles.value}>
                {t('notifications.preferences.offset', { count: offset })}
              </Text>
            ))
          )}

          <Text style={styles.metaLine} accessibilityRole="text">
            {data.source === 'ORG'
              ? t('notifications.preferences.sourceOrg')
              : t('notifications.preferences.sourceDefault')}
          </Text>

          <Text style={styles.label}>
            {t('notifications.preferences.defaultLabel')}
          </Text>
          <Text style={styles.value}>
            {data.verticalDefaultMinutes
              .map((m) =>
                t('notifications.preferences.offset', { count: m }),
              )
              .join(', ')}
          </Text>

          <Text style={styles.label}>
            {t('notifications.preferences.boundsLabel')}
          </Text>
          <Text style={styles.value}>
            {t('notifications.preferences.bounds', {
              min: data.minMinutes,
              max: data.maxMinutes,
              count: data.maxCount,
            })}
          </Text>

          <Text style={styles.note} accessibilityRole="text">
            {t('notifications.preferences.readOnly')}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 8 },
  section: { marginTop: 8, gap: 2 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 10, color: '#444' },
  value: { fontSize: 16 },
  metaLine: { fontSize: 14, color: '#444', marginTop: 6 },
  note: { fontSize: 13, color: '#444', marginTop: 16 },
});
