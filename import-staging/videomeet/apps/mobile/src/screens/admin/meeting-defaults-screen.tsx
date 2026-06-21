import { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { roleHasPermission } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useOrgDefaults,
  useUpdateOrgDefaults,
  type UpdateOrgMeetingDefaultsDto,
} from '../../hooks/use-admin-console';
import { ApiErrorText } from '../../components/api-error-text';
import {
  admissionPolicyLabel,
  layoutModeLabel,
  screenSharePolicyLabel,
  type AdmissionPolicy,
  type LayoutMode,
  type ScreenSharePolicy,
} from '../../lib/labels';

/**
 * Feature 014 (US1) — the org meeting-defaults editor. A controlled form for the
 * admission policy, recording default, layout mode, chat toggle, screen-share
 * policy, and reminder offsets, seeded from the server's effective defaults
 * (DEFAULT vs ORG source shown as TEXT). Owner/Admin save (privileged + MFA-gated
 * server-side); other roles see the values read-only with the controls disabled —
 * authorization is always server-side (Article VI). Mirrors apps/admin's
 * MeetingDefaultsPage.
 */
const ADMISSION: AdmissionPolicy[] = ['WAITING_ROOM', 'OPEN'];
const LAYOUTS: LayoutMode[] = ['DEFAULT', 'SPEAKER', 'GRID', 'SPOTLIGHT'];
const SHARE: ScreenSharePolicy[] = ['HOST_ONLY', 'EVERYONE'];

export function AdminMeetingDefaultsScreen() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;
  const defaults = useOrgDefaults(orgId, { enabled: orgId !== null });
  const update = useUpdateOrgDefaults(orgId ?? '');

  const canManage =
    org !== null && roleHasPermission(org.role, 'org:settings:update');

  const [form, setForm] = useState<UpdateOrgMeetingDefaultsDto | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (defaults.data !== undefined && form === null) {
      setForm({
        admissionPolicy: defaults.data.admissionPolicy,
        recordingDefault: defaults.data.recordingDefault,
        layoutMode: defaults.data.layoutMode,
        chatEnabled: defaults.data.chatEnabled,
        screenSharePolicy: defaults.data.screenSharePolicy,
        reminderOffsetsMinutes: defaults.data.reminderOffsetsMinutes,
      });
    }
  }, [defaults.data, form]);

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('admin.defaults.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const onSave = (): void => {
    if (form === null) return;
    setSaved(false);
    update.mutate(form, { onSuccess: () => setSaved(true) });
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('admin.defaults.title')}
      </Text>
      <Text style={styles.intro}>{t('admin.defaults.intro')}</Text>
      {!canManage ? (
        <Text style={styles.readOnly} accessibilityRole="text">
          {t('admin.defaults.readOnlyNote')}
        </Text>
      ) : null}

      {defaults.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={defaults.error} />

      {defaults.data !== undefined ? (
        <Text style={styles.source} accessibilityRole="text">
          {defaults.data.source === 'ORG'
            ? t('admin.defaults.sourceOrg')
            : t('admin.defaults.sourceDefault')}
        </Text>
      ) : null}

      {form !== null ? (
        <>
          <Text style={styles.label}>{t('admin.defaults.admissionLabel')}</Text>
          <View style={styles.chips}>
            {ADMISSION.map((option) => (
              <Chip
                key={option}
                selected={form.admissionPolicy === option}
                disabled={!canManage}
                label={admissionPolicyLabel(t, option)}
                onPress={() =>
                  setForm({ ...form, admissionPolicy: option })
                }
              />
            ))}
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.label}>
              {t('admin.defaults.recordingLabel')}
            </Text>
            <Switch
              accessibilityLabel={t('admin.defaults.recordingLabel')}
              value={form.recordingDefault}
              disabled={!canManage}
              onValueChange={(v) => setForm({ ...form, recordingDefault: v })}
            />
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.label}>{t('admin.defaults.chatLabel')}</Text>
            <Switch
              accessibilityLabel={t('admin.defaults.chatLabel')}
              value={form.chatEnabled}
              disabled={!canManage}
              onValueChange={(v) => setForm({ ...form, chatEnabled: v })}
            />
          </View>

          <Text style={styles.label}>{t('admin.defaults.layoutLabel')}</Text>
          <View style={styles.chips}>
            {LAYOUTS.map((option) => (
              <Chip
                key={option}
                selected={form.layoutMode === option}
                disabled={!canManage}
                label={layoutModeLabel(t, option)}
                onPress={() => setForm({ ...form, layoutMode: option })}
              />
            ))}
          </View>

          <Text style={styles.label}>{t('admin.defaults.shareLabel')}</Text>
          <View style={styles.chips}>
            {SHARE.map((option) => (
              <Chip
                key={option}
                selected={form.screenSharePolicy === option}
                disabled={!canManage}
                label={screenSharePolicyLabel(t, option)}
                onPress={() =>
                  setForm({ ...form, screenSharePolicy: option })
                }
              />
            ))}
          </View>

          <Text style={styles.label}>{t('admin.defaults.remindersLabel')}</Text>
          <Text style={styles.value}>
            {form.reminderOffsetsMinutes.length === 0
              ? t('admin.defaults.remindersNone')
              : form.reminderOffsetsMinutes
                  .map((m) => t('admin.defaults.reminderOffset', { count: m }))
                  .join(', ')}
          </Text>

          <ApiErrorText error={update.error} />
          {saved ? (
            <Text style={styles.saved} accessibilityRole="text">
              {t('admin.defaults.saved')}
            </Text>
          ) : null}

          {canManage ? (
            <Pressable
              style={styles.button}
              accessibilityRole="button"
              accessibilityState={{ disabled: update.isPending }}
              disabled={update.isPending}
              onPress={onSave}
            >
              <Text style={styles.buttonText}>
                {update.isPending
                  ? t('admin.defaults.saving')
                  : t('admin.defaults.save')}
              </Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function Chip({
  selected,
  disabled,
  label,
  onPress,
}: {
  selected: boolean;
  disabled: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.chip, selected ? styles.chipSelected : null]}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
    >
      <Text style={selected ? styles.chipTextSelected : styles.chipText}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444', marginBottom: 4 },
  readOnly: { fontSize: 13, color: '#7a3d00', marginBottom: 4 },
  source: { fontSize: 13, color: '#444', marginTop: 4 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 12, color: '#444' },
  value: { fontSize: 15 },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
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
  saved: { fontSize: 14, color: '#1a7f37', marginTop: 8 },
  button: {
    marginTop: 20,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
  },
  buttonText: { color: '#ffffff', fontSize: 16, fontWeight: '600' },
});
