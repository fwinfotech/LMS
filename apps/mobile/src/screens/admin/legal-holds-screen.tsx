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
  useLegalHolds,
  useLiftLegalHold,
  usePlaceLegalHold,
  type PlaceLegalHoldDto,
} from '../../hooks/use-admin-console';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import {
  legalHoldScopeLabel,
  legalHoldStatusLabel,
  retentionDataClassLabel,
  type LegalHoldScopeType,
  type LegalHoldStatus,
  type RetentionDataClass,
} from '../../lib/labels';

/**
 * Feature 014 (US5) — the legal-hold register + editor. Lists each hold's data
 * class, scope (SESSION/FILE) + id, status (ACTIVE/LIFTED as TEXT), reason, and
 * placed/lifted timestamps; Owner/Admin place a new hold or lift an active one
 * (privileged + MFA-gated server-side; double-lift → 409). Mirrors apps/admin's
 * LegalHoldsPage. Authorization is always server-side (Article VI).
 */
const DATA_CLASSES: RetentionDataClass[] = [
  'CHAT',
  'RECORDING',
  'FILE',
  'ATTENDANCE',
  'AUDIT_LOG',
];
const SCOPES: LegalHoldScopeType[] = ['SESSION', 'FILE'];

export function AdminLegalHoldsScreen() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;
  const holds = useLegalHolds(orgId, {}, { enabled: orgId !== null });
  const place = usePlaceLegalHold(orgId ?? '');
  const lift = useLiftLegalHold(orgId ?? '');

  const canManage =
    org !== null && roleHasPermission(org.role, 'legalhold:manage');

  const [dataClass, setDataClass] = useState<RetentionDataClass>('CHAT');
  const [scopeType, setScopeType] = useState<LegalHoldScopeType>('SESSION');
  const [scopeId, setScopeId] = useState('');
  const [reason, setReason] = useState('');
  const [scopeError, setScopeError] = useState(false);

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('admin.legalHolds.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const onPlace = (): void => {
    if (scopeId.trim() === '') {
      setScopeError(true);
      return;
    }
    setScopeError(false);
    const body: PlaceLegalHoldDto = {
      dataClass:
        dataClass as PlaceLegalHoldDto['dataClass'],
      scopeType,
      scopeId: scopeId.trim(),
      ...(reason.trim() !== '' ? { reason: reason.trim() } : {}),
    };
    place.mutate(body, {
      onSuccess: () => {
        setScopeId('');
        setReason('');
      },
    });
  };

  const items = holds.data?.items ?? [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('admin.legalHolds.title')}
      </Text>
      <Text style={styles.intro}>{t('admin.legalHolds.intro')}</Text>
      {!canManage ? (
        <Text style={styles.readOnly} accessibilityRole="text">
          {t('admin.legalHolds.readOnlyNote')}
        </Text>
      ) : null}

      {canManage ? (
        <View style={styles.formBox}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('admin.legalHolds.placeHeading')}
          </Text>
          <ApiErrorText error={place.error} />

          <Text style={styles.label}>{t('admin.legalHolds.dataClass')}</Text>
          <View style={styles.chips}>
            {DATA_CLASSES.map((dc) => (
              <Chip
                key={dc}
                selected={dataClass === dc}
                label={retentionDataClassLabel(t, dc)}
                onPress={() => setDataClass(dc)}
              />
            ))}
          </View>

          <Text style={styles.label}>{t('admin.legalHolds.scopeType')}</Text>
          <View style={styles.chips}>
            {SCOPES.map((sc) => (
              <Chip
                key={sc}
                selected={scopeType === sc}
                label={legalHoldScopeLabel(t, sc)}
                onPress={() => setScopeType(sc)}
              />
            ))}
          </View>

          <Text style={styles.label}>{t('admin.legalHolds.scopeId')}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('admin.legalHolds.scopeId')}
            autoCapitalize="none"
            autoCorrect={false}
            value={scopeId}
            onChangeText={setScopeId}
          />
          {scopeError ? (
            <Text style={styles.fieldError} accessibilityRole="alert">
              {t('validation.required')}
            </Text>
          ) : null}

          <Text style={styles.label}>{t('admin.legalHolds.reason')}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('admin.legalHolds.reason')}
            value={reason}
            onChangeText={setReason}
          />

          <Pressable
            style={styles.button}
            accessibilityRole="button"
            accessibilityState={{ disabled: place.isPending }}
            disabled={place.isPending}
            onPress={onPlace}
          >
            <Text style={styles.buttonText}>
              {place.isPending
                ? t('admin.legalHolds.placing')
                : t('admin.legalHolds.place')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('admin.legalHolds.listHeading')}
      </Text>
      {holds.isPending ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={holds.error} />
      <ApiErrorText error={lift.error} />
      {holds.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">{t('admin.legalHolds.empty')}</Text>
      ) : null}

      {items.map((hold) => (
        <View key={hold.id} style={styles.row} testID={`legal-hold-${hold.id}`}>
          <Text style={styles.rowTitle}>
            {retentionDataClassLabel(
              t,
              hold.dataClass as RetentionDataClass,
            )}{' '}
            · {legalHoldScopeLabel(t, hold.scopeType as LegalHoldScopeType)}
          </Text>
          <Text style={styles.rowMeta}>{hold.scopeId}</Text>
          <Text
            style={styles.rowStatus}
            accessibilityRole="text"
            testID={`legal-hold-status-${hold.id}`}
          >
            {legalHoldStatusLabel(t, hold.status as LegalHoldStatus)}
          </Text>
          {hold.reason !== null ? (
            <Text style={styles.rowMeta}>{hold.reason}</Text>
          ) : null}
          <Text style={styles.rowMeta}>
            {t('admin.legalHolds.placedAt', {
              time: formatDateTime(hold.placedAt, i18n.language),
            })}
          </Text>
          {canManage && hold.status === 'ACTIVE' ? (
            <Pressable
              style={styles.smallButtonOutline}
              accessibilityRole="button"
              accessibilityState={{ disabled: lift.isPending }}
              disabled={lift.isPending}
              onPress={() => lift.mutate({ id: hold.id })}
              testID={`legal-hold-lift-${hold.id}`}
            >
              <Text style={styles.smallButtonOutlineText}>
                {t('admin.legalHolds.lift')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

function Chip({
  selected,
  label,
  onPress,
}: {
  selected: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.chip, selected ? styles.chipSelected : null]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
    >
      <Text style={selected ? styles.chipTextSelected : styles.chipText}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444' },
  readOnly: { fontSize: 13, color: '#7a3d00' },
  formBox: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    gap: 2,
  },
  sectionTitle: { fontSize: 16, fontWeight: '600', marginTop: 8 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 10, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  fieldError: { color: '#b00020', fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  chipSelected: { backgroundColor: '#1f6feb' },
  chipText: { color: '#1f6feb', fontSize: 13 },
  chipTextSelected: { color: '#ffffff', fontSize: 13 },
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
    gap: 2,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowMeta: { fontSize: 14, color: '#444' },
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
