import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { roleHasPermission, z } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useCalendarConnections,
  useConnectCalendar,
  useDisconnectCalendar,
} from '../../hooks/use-integrations';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import {
  calendarProviderLabel,
  calendarStatusLabel,
  type CalendarConnectionStatus,
  type CalendarProvider,
} from '../../lib/labels';

/**
 * Feature 019 (US3) — the calendar-connection surface. Connect (provider select +
 * optional account label) / list / disconnect, with the mock/no-live note (no live
 * OAuth in this build). Typed errors (CALENDAR_ALREADY_CONNECTED,
 * CALENDAR_NOT_CONNECTED) surface via ApiErrorText. Status by TEXT (WCAG);
 * authorization is always server-side. Mirrors apps/admin's CalendarPage.
 */
const connectSchema = z.object({
  provider: z.enum(['GOOGLE', 'MICROSOFT']),
  accountLabel: z.string(),
});

type ConnectFormValues = z.infer<typeof connectSchema>;

const PROVIDERS: CalendarProvider[] = ['GOOGLE', 'MICROSOFT'];

export function AdminCalendarScreen() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const canManage =
    org !== null && roleHasPermission(org.role, 'integration:manage');

  const list = useCalendarConnections(orgId, { enabled: orgId !== null });
  const connect = useConnectCalendar(orgId ?? '');
  const disconnect = useDisconnectCalendar(orgId ?? '');

  const { control, handleSubmit, reset } = useForm<ConnectFormValues>({
    resolver: zodResolver(connectSchema),
    defaultValues: { provider: 'GOOGLE', accountLabel: '' },
  });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('integrations.calendar.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const onConnect = handleSubmit((values) => {
    connect.mutate(
      {
        provider: values.provider,
        ...(values.accountLabel.trim() !== ''
          ? { accountLabel: values.accountLabel.trim() }
          : {}),
      },
      { onSuccess: () => reset() },
    );
  });

  const items = list.data?.items ?? [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('integrations.calendar.title')}
      </Text>
      <Text style={styles.intro}>{t('integrations.calendar.intro')}</Text>
      <Text
        style={styles.mockNote}
        accessibilityRole="text"
        testID="calendar-mock-note"
      >
        {t('integrations.calendar.mockNote')}
      </Text>
      {!canManage ? (
        <Text style={styles.readOnly} accessibilityRole="text">
          {t('integrations.calendar.readOnlyNote')}
        </Text>
      ) : null}

      {canManage ? (
        <View style={styles.formBox}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('integrations.calendar.connectHeading')}
          </Text>
          <ApiErrorText error={connect.error} />

          <Text style={styles.label}>
            {t('integrations.calendar.provider')}
          </Text>
          <Controller
            control={control}
            name="provider"
            render={({ field: { onChange, value } }) => (
              <View style={styles.chips}>
                {PROVIDERS.map((provider) => {
                  const selected = value === provider;
                  return (
                    <Pressable
                      key={provider}
                      style={[
                        styles.chip,
                        selected ? styles.chipSelected : null,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => onChange(provider)}
                      testID={`calendar-provider-${provider}`}
                    >
                      <Text
                        style={
                          selected ? styles.chipTextSelected : styles.chipText
                        }
                      >
                        {calendarProviderLabel(t, provider)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          />

          <Text style={styles.label}>
            {t('integrations.calendar.accountLabel')}
          </Text>
          <Controller
            control={control}
            name="accountLabel"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={styles.input}
                accessibilityLabel={t('integrations.calendar.accountLabel')}
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
              />
            )}
          />

          <Pressable
            style={styles.button}
            accessibilityRole="button"
            accessibilityState={{ disabled: connect.isPending }}
            disabled={connect.isPending}
            onPress={onConnect}
            testID="calendar-connect-submit"
          >
            <Text style={styles.buttonText}>
              {connect.isPending
                ? t('integrations.calendar.connecting')
                : t('integrations.calendar.connect')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <ApiErrorText error={disconnect.error} />
      {list.isPending ? (
        <Text accessibilityRole="text">
          {t('integrations.calendar.loading')}
        </Text>
      ) : null}
      <ApiErrorText error={list.error} />
      {list.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">
          {t('integrations.calendar.empty')}
        </Text>
      ) : null}

      {items.map((conn) => (
        <View
          key={conn.id}
          style={styles.row}
          testID={`calendar-row-${conn.id}`}
        >
          <Text style={styles.rowTitle}>
            {calendarProviderLabel(t, conn.provider as CalendarProvider)}
          </Text>
          <Text style={styles.rowMeta}>
            {conn.accountLabel ?? t('integrations.calendar.noLabel')}
          </Text>
          <Text
            style={styles.rowStatus}
            accessibilityRole="text"
            testID={`calendar-status-${conn.id}`}
          >
            {calendarStatusLabel(t, conn.status as CalendarConnectionStatus)}
          </Text>
          <Text style={styles.rowMeta}>
            {formatDateTime(conn.createdAt, i18n.language)}
          </Text>
          {canManage && conn.status === 'CONNECTED' ? (
            <Pressable
              style={styles.smallButtonOutline}
              accessibilityRole="button"
              accessibilityState={{ disabled: disconnect.isPending }}
              disabled={disconnect.isPending}
              onPress={() => disconnect.mutate(conn.id)}
              testID={`calendar-disconnect-${conn.id}`}
            >
              <Text style={styles.smallButtonOutlineText}>
                {t('integrations.calendar.disconnect')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444' },
  mockNote: { fontSize: 13, color: '#7a3d00' },
  readOnly: { fontSize: 13, color: '#7a3d00' },
  formBox: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
    gap: 2,
  },
  sectionTitle: { fontSize: 16, fontWeight: '600' },
  label: { fontSize: 13, fontWeight: '500', marginTop: 10, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 14,
  },
  chipSelected: { backgroundColor: '#1f6feb' },
  chipText: { color: '#1f6feb', fontSize: 14 },
  chipTextSelected: { color: '#ffffff', fontSize: 14 },
  button: {
    marginTop: 16,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
    gap: 1,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowMeta: { fontSize: 13, color: '#444' },
  rowStatus: { fontSize: 14, fontWeight: '600' },
  smallButtonOutline: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  smallButtonOutlineText: { color: '#1f6feb', fontSize: 14, fontWeight: '600' },
});
