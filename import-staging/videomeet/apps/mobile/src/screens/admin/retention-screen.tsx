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
import { roleHasPermission } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useRetention,
  useUpdateRetention,
  type RetentionItemDto,
} from '../../hooks/use-admin-console';
import { ApiErrorText } from '../../components/api-error-text';
import {
  retentionDataClassLabel,
  retentionModeLabel,
  type RetentionDataClass,
} from '../../lib/labels';

/**
 * Feature 014 (US4) — the per-data-class retention editor. Lists each data class
 * with its effective mode (DAYS / RETAIN), retention days, source (DEFAULT vs ORG),
 * and bounds, and lets Owner/Admin set a per-class value (privileged + MFA-gated
 * server-side; out-of-bounds → 400). Status/source by TEXT (WCAG). Other roles see
 * the values read-only. Mirrors apps/admin's RetentionPage.
 */
export function AdminRetentionScreen() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;
  const retention = useRetention(orgId, { enabled: orgId !== null });
  const update = useUpdateRetention(orgId ?? '');

  const canManage =
    org !== null && roleHasPermission(org.role, 'retention:manage');

  const [editing, setEditing] = useState<string | null>(null);
  const [daysInput, setDaysInput] = useState('');

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('admin.retention.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const onSaveDays = (item: RetentionItemDto): void => {
    const days = Number(daysInput.replace(/[^0-9]/g, ''));
    update.mutate(
      { dataClass: item.dataClass, body: { mode: 'DAYS', retentionDays: days } },
      { onSuccess: () => setEditing(null) },
    );
  };

  const onSetRetain = (item: RetentionItemDto): void => {
    update.mutate(
      { dataClass: item.dataClass, body: { mode: 'RETAIN' } },
      { onSuccess: () => setEditing(null) },
    );
  };

  const items = retention.data?.items ?? [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('admin.retention.title')}
      </Text>
      <Text style={styles.intro}>{t('admin.retention.intro')}</Text>
      {!canManage ? (
        <Text style={styles.readOnly} accessibilityRole="text">
          {t('admin.retention.readOnlyNote')}
        </Text>
      ) : null}

      {retention.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={retention.error} />
      <ApiErrorText error={update.error} />

      {items.map((item) => (
        <View
          key={item.dataClass}
          style={styles.row}
          testID={`retention-${item.dataClass}`}
        >
          <Text style={styles.rowTitle}>
            {retentionDataClassLabel(t, item.dataClass as RetentionDataClass)}
          </Text>
          <Text style={styles.rowMeta} accessibilityRole="text">
            {item.mode === 'DAYS' && item.retentionDays !== null
              ? t('admin.retention.daysValue', {
                  mode: retentionModeLabel(t, item.mode),
                  count: item.retentionDays,
                })
              : retentionModeLabel(t, item.mode)}
          </Text>
          <Text style={styles.rowMeta} accessibilityRole="text">
            {item.source === 'ORG'
              ? t('admin.retention.sourceOrg')
              : t('admin.retention.sourceDefault')}
          </Text>
          <Text style={styles.rowMeta}>
            {t('admin.retention.bounds', {
              min: item.minDays,
              max: item.maxDays ?? t('admin.retention.noMax'),
            })}
          </Text>

          {canManage ? (
            editing === item.dataClass ? (
              <View style={styles.editBox}>
                <Text style={styles.label}>
                  {t('admin.retention.daysLabel')}
                </Text>
                <TextInput
                  style={styles.input}
                  accessibilityLabel={t('admin.retention.daysLabel')}
                  keyboardType="number-pad"
                  value={daysInput}
                  onChangeText={setDaysInput}
                />
                <View style={styles.editActions}>
                  <Pressable
                    style={styles.smallButton}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: update.isPending }}
                    disabled={update.isPending}
                    onPress={() => onSaveDays(item)}
                  >
                    <Text style={styles.smallButtonText}>
                      {t('admin.retention.saveDays')}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.smallButtonOutline}
                    accessibilityRole="button"
                    onPress={() => onSetRetain(item)}
                  >
                    <Text style={styles.smallButtonOutlineText}>
                      {t('admin.retention.setRetain')}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.smallButtonOutline}
                    accessibilityRole="button"
                    onPress={() => setEditing(null)}
                  >
                    <Text style={styles.smallButtonOutlineText}>
                      {t('common.cancel')}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                style={styles.smallButtonOutline}
                accessibilityRole="button"
                onPress={() => {
                  setEditing(item.dataClass);
                  setDaysInput(
                    item.retentionDays !== null
                      ? String(item.retentionDays)
                      : '',
                  );
                }}
              >
                <Text style={styles.smallButtonOutlineText}>
                  {t('admin.retention.edit')}
                </Text>
              </Pressable>
            )
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444' },
  readOnly: { fontSize: 13, color: '#7a3d00' },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    gap: 2,
  },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  rowMeta: { fontSize: 14, color: '#444' },
  label: { fontSize: 13, fontWeight: '500', marginTop: 8, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  editBox: { marginTop: 8, gap: 4 },
  editActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  smallButton: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  smallButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  smallButtonOutline: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginTop: 8,
  },
  smallButtonOutlineText: { color: '#1f6feb', fontSize: 14, fontWeight: '600' },
});
