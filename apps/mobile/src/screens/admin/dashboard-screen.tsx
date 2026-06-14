import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useOrgContext } from '../../context/auth-context';
import {
  useCompliance,
  useDashboard,
  type ChecklistItemDto,
} from '../../hooks/use-admin-console';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import {
  checklistStatusLabel,
  complianceBandLabel,
  type ChecklistStatus,
  type ComplianceBand,
} from '../../lib/labels';

/**
 * Feature 014 (US2/US6) — the org dashboard: the health score + band, the
 * compliance-readiness checklist (each item PASS/ATTENTION as TEXT with its
 * server-supplied explanation key + remediation section), the usage summary
 * counts, and the recent-activity slice (the 009 explorer rendered with the
 * viewer's redaction). Read-only; tenant-scoped server-side. Status is conveyed
 * by TEXT, never color-only (WCAG). Mirrors apps/admin's DashboardPage +
 * CompliancePage.
 */
export function AdminDashboardScreen() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const dashboard = useDashboard(orgId, { enabled: orgId !== null });
  const compliance = useCompliance(orgId, { enabled: orgId !== null });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('admin.dashboard.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const data = dashboard.data;
  const comp = compliance.data;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('admin.dashboard.title')}
      </Text>

      {dashboard.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={dashboard.error} />
      <ApiErrorText error={compliance.error} />

      {data !== undefined ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('admin.dashboard.counts.title')}
          </Text>
          <Text style={styles.metric}>
            {t('admin.dashboard.counts.members', {
              count: data.counts.members,
            })}
          </Text>
          <Text style={styles.metric}>
            {t('admin.dashboard.counts.upcoming', {
              count: data.counts.upcomingMeetings,
            })}
          </Text>
          <Text style={styles.metric}>
            {t('admin.dashboard.counts.active', {
              count: data.counts.activeMeetings,
            })}
          </Text>
          <Text style={styles.metric}>
            {t('admin.dashboard.counts.recordings', {
              count: data.counts.recordings,
            })}
          </Text>
          <Text style={styles.metric} testID="dashboard-open-compliance">
            {t('admin.dashboard.counts.compliance', {
              count: data.counts.openComplianceItems,
            })}
          </Text>
        </View>
      ) : null}

      {comp !== undefined ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('admin.dashboard.healthTitle')}
          </Text>
          <Text style={styles.health} testID="dashboard-health">
            {t('admin.compliance.score', { score: comp.health.score })} ·{' '}
            {complianceBandLabel(t, comp.health.band as ComplianceBand)}
          </Text>
          <Text style={styles.summary}>
            {t('admin.dashboard.checklistSummary', {
              pass: comp.checklist.summary.pass,
              attention: comp.checklist.summary.attention,
            })}
          </Text>
          {comp.checklist.items.map((item: ChecklistItemDto) => (
            <View
              key={item.id}
              style={styles.checkRow}
              testID={`checklist-${item.id}`}
            >
              <Text style={styles.checkStatus} accessibilityRole="text">
                {checklistStatusLabel(t, item.status as ChecklistStatus)}
              </Text>
              <Text style={styles.checkId}>{item.id}</Text>
              <Text style={styles.checkMeta}>{item.remediationSection}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {data !== undefined ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('admin.dashboard.activity.title')}
          </Text>
          {data.recentActivity.length === 0 ? (
            <Text accessibilityRole="text">
              {t('admin.dashboard.activity.empty')}
            </Text>
          ) : (
            data.recentActivity.map((event) => (
              <View
                key={event.id}
                style={styles.activityRow}
                testID={`activity-${event.id}`}
              >
                <Text style={styles.activityAction}>{event.action}</Text>
                <Text style={styles.activityMeta}>
                  {event.actor.displayName ?? event.actor.kind} ·{' '}
                  {formatDateTime(event.createdAt, i18n.language)}
                </Text>
              </View>
            ))
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  section: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    gap: 4,
  },
  sectionTitle: { fontSize: 16, fontWeight: '600' },
  metric: { fontSize: 15 },
  health: { fontSize: 16, fontWeight: '600' },
  summary: { fontSize: 14, color: '#444' },
  checkRow: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderColor: '#f0f0f0',
    gap: 1,
  },
  checkStatus: { fontSize: 14, fontWeight: '600' },
  checkId: { fontSize: 14 },
  checkMeta: { fontSize: 13, color: '#444' },
  activityRow: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderColor: '#f0f0f0',
  },
  activityAction: { fontSize: 14, fontWeight: '500' },
  activityMeta: { fontSize: 13, color: '#444' },
});
