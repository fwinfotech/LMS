import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useOrgContext } from '../../context/auth-context';
import {
  useDiagnosticsHealth,
  useDiagnosticsTimeline,
} from '../../hooks/use-admin-console';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import {
  componentHealthLabel,
  type ComponentHealthStatus,
} from '../../lib/labels';

/**
 * Feature 014 (US3) — the redacted support-diagnostics view. Read-only operational
 * component health (UP/DEGRADED/DOWN as TEXT) plus a SUPPORT-redacted session
 * timeline looked up by session ref — bodies/files/media are already stripped
 * server-side (the forced SUPPORT profile; the client never reveals what the
 * server did not send). Mirrors apps/admin's DiagnosticsPage.
 */
export function AdminDiagnosticsScreen() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const health = useDiagnosticsHealth(orgId, { enabled: orgId !== null });
  const [sessionRefInput, setSessionRefInput] = useState('');
  const [activeRef, setActiveRef] = useState<string | null>(null);
  const timeline = useDiagnosticsTimeline(orgId, activeRef, {
    enabled: activeRef !== null,
  });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('admin.diagnostics.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const components = health.data?.components ?? [];
  const timelineItems = timeline.data?.items ?? [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('admin.diagnostics.title')}
      </Text>
      <Text style={styles.intro}>{t('admin.diagnostics.intro')}</Text>
      <Text style={styles.redactNote} accessibilityRole="text">
        {t('admin.diagnostics.redactionNote')}
      </Text>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('admin.diagnostics.healthTitle')}
      </Text>
      {health.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={health.error} />
      {components.map((component) => (
        <View
          key={component.name}
          style={styles.row}
          testID={`diagnostics-component-${component.name}`}
        >
          <Text style={styles.rowTitle}>{component.name}</Text>
          <Text
            style={styles.rowStatus}
            accessibilityRole="text"
            testID={`diagnostics-status-${component.name}`}
          >
            {componentHealthLabel(
              t,
              component.status as ComponentHealthStatus,
            )}
          </Text>
          {component.detail !== undefined ? (
            <Text style={styles.rowMeta}>{component.detail}</Text>
          ) : null}
        </View>
      ))}
      {health.data !== undefined ? (
        <Text style={styles.rowMeta} accessibilityRole="text">
          {t('admin.diagnostics.checkedAt', {
            time: formatDateTime(health.data.checkedAt, i18n.language),
          })}
        </Text>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('admin.diagnostics.timelineTitle')}
      </Text>
      <Text style={styles.label}>{t('admin.diagnostics.sessionRefLabel')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('admin.diagnostics.sessionRefLabel')}
        autoCapitalize="none"
        autoCorrect={false}
        value={sessionRefInput}
        onChangeText={setSessionRefInput}
      />
      <Pressable
        style={[
          styles.button,
          sessionRefInput.trim() === '' ? styles.buttonDisabled : null,
        ]}
        accessibilityRole="button"
        accessibilityState={{ disabled: sessionRefInput.trim() === '' }}
        disabled={sessionRefInput.trim() === ''}
        onPress={() => setActiveRef(sessionRefInput.trim())}
      >
        <Text style={styles.buttonText}>
          {t('admin.diagnostics.loadTimeline')}
        </Text>
      </Pressable>

      {activeRef !== null ? (
        <>
          {timeline.isPending ? (
            <Text accessibilityRole="text">{t('common.loading')}</Text>
          ) : null}
          <ApiErrorText error={timeline.error} />
          {timeline.isSuccess && timelineItems.length === 0 ? (
            <Text accessibilityRole="text">
              {t('admin.diagnostics.timelineEmpty')}
            </Text>
          ) : null}
          {timelineItems.map((event) => (
            <View
              key={event.id}
              style={styles.row}
              testID={`diagnostics-event-${event.id}`}
            >
              <Text style={styles.rowTitle}>{event.action}</Text>
              <Text style={styles.rowMeta}>
                {event.actor.displayName ?? event.actor.kind} ·{' '}
                {formatDateTime(event.createdAt, i18n.language)}
              </Text>
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 6 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444' },
  redactNote: { fontSize: 13, color: '#7a3d00' },
  sectionTitle: { fontSize: 16, fontWeight: '600', marginTop: 12 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 8, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    gap: 1,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowStatus: { fontSize: 14, fontWeight: '600' },
  rowMeta: { fontSize: 13, color: '#444' },
  button: {
    marginTop: 10,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonDisabled: { backgroundColor: '#9bbcf0' },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
});
