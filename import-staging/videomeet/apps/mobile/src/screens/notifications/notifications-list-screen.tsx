import { useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useOrgContext } from '../../context/auth-context';
import {
  useNotificationLog,
  type NotificationLogItemDto,
} from '../../hooks/use-notifications';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import {
  notificationChannelLabel,
  notificationKindLabel,
  notificationStatusLabel,
} from '../../lib/labels';
import type { NotificationsStackParamList } from '../../navigation/types';

/**
 * Feature 016 — the in-app notifications/reminders feed (US6). Renders the delivery
 * log (cursor-paged, read-only — there is NO resend on this surface) with each
 * item's kind, channel, status, recipient, and time. Reminders surface in-app here.
 * A header action opens the reminder-preferences screen. The status is shown as
 * explicit TEXT (never color-only). Mirrors apps/admin's notification-log read.
 */
type Nav = NativeStackNavigationProp<
  NotificationsStackParamList,
  'NotificationsList'
>;

export function NotificationsListScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<Nav>();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const [cursor] = useState<string | undefined>(undefined);
  const log = useNotificationLog(
    orgId,
    cursor !== undefined ? { cursor } : {},
    { enabled: orgId !== null },
  );

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('notifications.list.title')}
        </Text>
        <Text accessibilityRole="text">
          {t('notifications.list.signinFirst')}
        </Text>
      </View>
    );
  }

  const items = log.data?.items ?? [];

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('notifications.list.title')}
      </Text>

      <Pressable
        style={styles.secondaryButton}
        accessibilityRole="button"
        onPress={() => navigation.navigate('NotificationPreferences')}
      >
        <Text style={styles.secondaryButtonText}>
          {t('notifications.list.preferences')}
        </Text>
      </Pressable>

      {log.isPending ? (
        <Text accessibilityRole="text">{t('notifications.list.loading')}</Text>
      ) : null}
      <ApiErrorText error={log.error} />

      {log.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">{t('notifications.list.empty')}</Text>
      ) : null}

      <FlatList<NotificationLogItemDto>
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Text style={styles.rowTitle}>
              {notificationKindLabel(t, item.kind)}
            </Text>
            <Text style={styles.rowMeta}>
              {notificationChannelLabel(t, item.channel)} ·{' '}
              {notificationStatusLabel(t, item.status)}
            </Text>
            {item.recipientDisplayName !== null ? (
              <Text style={styles.rowMeta}>{item.recipientDisplayName}</Text>
            ) : null}
            <Text style={styles.rowMeta}>
              {formatDateTime(item.createdAt, i18n.language)}
            </Text>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  secondaryButtonText: { color: '#1f6feb', fontSize: 15, fontWeight: '600' },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    gap: 2,
  },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  rowMeta: { fontSize: 14, color: '#444' },
});
