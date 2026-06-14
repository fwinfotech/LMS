import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { roleHasPermission } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useRevenueAnalytics,
  useUsageAnalytics,
  useVerticalAnalytics,
  type RangePreset,
} from '../../hooks/use-analytics';
import { AnalyticsReportView } from '../../components/analytics-report-view';
import { ApiErrorText } from '../../components/api-error-text';

/**
 * Feature 018 — the analytics dashboards. A date-range preset filter (last7/30/90),
 * tabbed reports (usage / vertical / revenue), each rendered as the ACCESSIBLE DATA
 * TABLE (the source of truth on mobile — no native chart deps; small-cohort
 * suppression shown as TEXT). Revenue is billing-gated: the tab is only shown for a
 * role with `billing:read`; server default-deny is the backstop. `analytics:read`
 * gates the rest. Mirrors apps/admin's analytics pages over the generated client only.
 */
const PRESETS: RangePreset[] = ['last7', 'last30', 'last90'];

type ReportTab = 'usage' | 'vertical' | 'revenue';

export function AdminAnalyticsScreen() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const canRevenue =
    org !== null && roleHasPermission(org.role, 'billing:read');

  const [preset, setPreset] = useState<RangePreset>('last30');
  const [tab, setTab] = useState<ReportTab>('usage');

  const usage = useUsageAnalytics(orgId, { preset });
  const vertical = useVerticalAnalytics(orgId, { preset });
  const revenue = useRevenueAnalytics(orgId, { preset }, { enabled: canRevenue });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('analytics.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const tabs: { key: ReportTab; label: string }[] = [
    { key: 'usage', label: t('analytics.tab.usage') },
    { key: 'vertical', label: t('analytics.tab.vertical') },
    ...(canRevenue
      ? [{ key: 'revenue' as ReportTab, label: t('analytics.tab.revenue') }]
      : []),
  ];

  const active =
    tab === 'usage' ? usage : tab === 'vertical' ? vertical : revenue;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('analytics.title')}
      </Text>
      <Text style={styles.intro}>{t('analytics.intro')}</Text>

      <Text style={styles.label}>{t('analytics.range.label')}</Text>
      <View style={styles.chips}>
        {PRESETS.map((option) => {
          const selected = preset === option;
          return (
            <Pressable
              key={option}
              style={[styles.chip, selected ? styles.chipSelected : null]}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setPreset(option)}
              testID={`analytics-range-${option}`}
            >
              <Text style={selected ? styles.chipTextSelected : styles.chipText}>
                {t(
                  option === 'last7'
                    ? 'analytics.range.last7'
                    : option === 'last30'
                      ? 'analytics.range.last30'
                      : 'analytics.range.last90',
                )}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.chips}>
        {tabs.map((tabItem) => {
          const selected = tab === tabItem.key;
          return (
            <Pressable
              key={tabItem.key}
              style={[styles.chip, selected ? styles.chipSelected : null]}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setTab(tabItem.key)}
              testID={`analytics-tab-${tabItem.key}`}
            >
              <Text style={selected ? styles.chipTextSelected : styles.chipText}>
                {tabItem.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {active.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={active.error} />
      {active.data !== undefined ? (
        <AnalyticsReportView report={active.data} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 4 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 8, color: '#444' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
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
});
