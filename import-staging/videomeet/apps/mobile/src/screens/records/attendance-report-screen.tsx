import { useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useOrgContext } from '../../context/auth-context';
import {
  useAttendanceReport,
  type AttendanceRecordItemDto,
  type AttendanceReportFilters,
} from '../../hooks/use-attendance';
import { ApiErrorText } from '../../components/api-error-text';
import { verdictLabel } from '../../lib/labels';

/**
 * Feature 013 — the practitioner attendance report (US2, read-only). Per-meeting +
 * date-range, keyset-paged (attendance:read; the client never authorizes — a member
 * lacking the permission gets a typed 403). Each row shows the participant, credited
 * minutes, and the effective verdict as explicit TEXT (never color-only). Editing /
 * overrides / exports stay on the admin surface — mobile is a read-only field view.
 */
export function AttendanceReportScreen() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const [meetingId, setMeetingId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState<AttendanceReportFilters>({});

  const report = useAttendanceReport(orgId, applied, { enabled: orgId !== null });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('attendance.report.title')}
        </Text>
        <Text accessibilityRole="text">
          {t('attendance.report.signinFirst')}
        </Text>
      </View>
    );
  }

  function applyFilters(): void {
    const next: AttendanceReportFilters = {};
    if (meetingId.trim() !== '') next.meetingId = meetingId.trim();
    if (from.trim() !== '') next.from = from.trim();
    if (to.trim() !== '') next.to = to.trim();
    setApplied(next);
  }

  function clearFilters(): void {
    setMeetingId('');
    setFrom('');
    setTo('');
    setApplied({});
  }

  const items = report.data?.items ?? [];

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('attendance.report.title')}
      </Text>
      <Text style={styles.intro}>{t('attendance.report.intro')}</Text>

      <Text style={styles.label}>{t('attendance.report.meetingLabel')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('attendance.report.meetingLabel')}
        autoCapitalize="none"
        autoCorrect={false}
        value={meetingId}
        onChangeText={setMeetingId}
      />
      <Text style={styles.label}>{t('attendance.report.fromLabel')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('attendance.report.fromLabel')}
        placeholder="2026-06-01"
        autoCapitalize="none"
        autoCorrect={false}
        value={from}
        onChangeText={setFrom}
      />
      <Text style={styles.label}>{t('attendance.report.toLabel')}</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={t('attendance.report.toLabel')}
        placeholder="2026-06-30"
        autoCapitalize="none"
        autoCorrect={false}
        value={to}
        onChangeText={setTo}
      />

      <View style={styles.actions}>
        <Pressable
          style={styles.button}
          accessibilityRole="button"
          onPress={applyFilters}
        >
          <Text style={styles.buttonText}>{t('attendance.report.apply')}</Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          onPress={clearFilters}
        >
          <Text style={styles.secondaryButtonText}>
            {t('attendance.report.clear')}
          </Text>
        </Pressable>
      </View>

      {report.isPending ? (
        <Text accessibilityRole="text">{t('attendance.report.loading')}</Text>
      ) : null}
      <ApiErrorText error={report.error} />

      {report.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">{t('attendance.report.empty')}</Text>
      ) : null}

      <FlatList<AttendanceRecordItemDto>
        data={items}
        keyExtractor={(record) => record.recordId}
        renderItem={({ item: record }) => (
          <View style={styles.row}>
            <Text style={styles.rowTitle}>{record.subject.displayName}</Text>
            <Text style={styles.rowMeta}>
              {t('attendance.report.credited')}:{' '}
              {t('attendance.self.minutes', { count: record.creditedMinutes })}
            </Text>
            <Text style={styles.rowMeta}>
              {t('attendance.report.result')}:{' '}
              {verdictLabel(t, record.effectiveVerdict)}
            </Text>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 6 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 8, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 15 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14, marginBottom: 8 },
  button: {
    flex: 1,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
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
