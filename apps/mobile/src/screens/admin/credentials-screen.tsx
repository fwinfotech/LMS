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
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ORG_ROLES, roleHasPermission, z, type OrgRole } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useIssueCredential,
  useMachineCredentials,
  useRevokeCredential,
  useRotateCredential,
  type IssuedCredentialDto,
} from '../../hooks/use-integrations';
import { ApiErrorText, FieldErrorText } from '../../components/api-error-text';
import { SecretOncePanel } from '../../components/secret-once-panel';
import { formatDateTime } from '../../lib/app-config';
import {
  credentialKindLabel,
  credentialStatusLabel,
  roleLabel,
  type CredentialKind,
  type CredentialStatus,
} from '../../lib/labels';

/**
 * Feature 019 (US4) — the machine-credential surface. Lists credentials
 * (keyId/kind/label/mappedRole/status/lastUsedAt — NEVER the secret), an RHF + Zod
 * issue form, and rotate / revoke actions. The plaintext secret from issue/rotate
 * is shown EXACTLY ONCE in a copy-once panel with a "won't be shown again" warning.
 * Typed errors (INTEGRATION_SCOPE_EXCEEDS_ISSUER, MFA_ENROLLMENT_REQUIRED) surface
 * via ApiErrorText. Status by TEXT (WCAG); the manage controls are disabled for a
 * read-only role — authorization is always server-side (Article VI). Mirrors
 * apps/admin's CredentialsPage.
 */
const issueSchema = z.object({
  kind: z.enum(['API_KEY', 'OAUTH_CLIENT']),
  label: z.string().min(1, { message: 'required' }).max(100),
  mappedRole: z.enum(ORG_ROLES),
});

type IssueFormValues = z.infer<typeof issueSchema>;

const KINDS: CredentialKind[] = ['API_KEY', 'OAUTH_CLIENT'];

export function AdminCredentialsScreen() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const canManage =
    org !== null && roleHasPermission(org.role, 'integration:manage');

  const list = useMachineCredentials(orgId, {}, { enabled: orgId !== null });
  const issue = useIssueCredential(orgId ?? '');
  const rotate = useRotateCredential(orgId ?? '');
  const revoke = useRevokeCredential(orgId ?? '');

  const [issued, setIssued] = useState<IssuedCredentialDto | null>(null);

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<IssueFormValues>({
    resolver: zodResolver(issueSchema),
    defaultValues: { kind: 'API_KEY', label: '', mappedRole: 'HOST' },
  });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('integrations.credentials.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const onIssue = handleSubmit((values) => {
    issue.mutate(
      { kind: values.kind, label: values.label, mappedRole: values.mappedRole },
      {
        onSuccess: (cred) => {
          setIssued(cred);
          reset();
        },
      },
    );
  });

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('integrations.credentials.title')}
      </Text>
      <Text style={styles.intro}>{t('integrations.credentials.intro')}</Text>
      {!canManage ? (
        <Text style={styles.readOnly} accessibilityRole="text">
          {t('integrations.credentials.readOnlyNote')}
        </Text>
      ) : null}

      {issued !== null ? (
        <View>
          <SecretOncePanel
            heading={t('integrations.credentials.issuedSecretHeading')}
            fields={[
              {
                label: t('integrations.credentials.keyIdLabel'),
                value: issued.keyId,
              },
              {
                label: t('integrations.credentials.secretLabel'),
                value: issued.secret,
              },
            ]}
            testID="credential-secret-panel"
          />
          <Pressable
            style={styles.smallButtonOutline}
            accessibilityRole="button"
            onPress={() => setIssued(null)}
            testID="credential-secret-dismiss"
          >
            <Text style={styles.smallButtonOutlineText}>
              {t('integrations.secretOnce.dismiss')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {canManage ? (
        <View style={styles.formBox}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('integrations.credentials.issueHeading')}
          </Text>
          <ApiErrorText error={issue.error} />

          <Text style={styles.label}>{t('integrations.credentials.kind')}</Text>
          <Controller
            control={control}
            name="kind"
            render={({ field: { onChange, value } }) => (
              <View style={styles.chips}>
                {KINDS.map((kind) => (
                  <Chip
                    key={kind}
                    selected={value === kind}
                    label={credentialKindLabel(t, kind)}
                    onPress={() => onChange(kind)}
                  />
                ))}
              </View>
            )}
          />

          <Text style={styles.label}>{t('integrations.credentials.label')}</Text>
          <Controller
            control={control}
            name="label"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={styles.input}
                accessibilityLabel={t('integrations.credentials.label')}
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
              />
            )}
          />
          <FieldErrorText message={errors.label?.message} />

          <Text style={styles.label}>
            {t('integrations.credentials.mappedRole')}
          </Text>
          <Controller
            control={control}
            name="mappedRole"
            render={({ field: { onChange, value } }) => (
              <View style={styles.chips}>
                {ORG_ROLES.map((role: OrgRole) => (
                  <Chip
                    key={role}
                    selected={value === role}
                    label={roleLabel(t, role)}
                    onPress={() => onChange(role)}
                  />
                ))}
              </View>
            )}
          />

          <Pressable
            style={styles.button}
            accessibilityRole="button"
            accessibilityState={{ disabled: issue.isPending }}
            disabled={issue.isPending}
            onPress={onIssue}
            testID="credential-issue-submit"
          >
            <Text style={styles.buttonText}>
              {issue.isPending
                ? t('integrations.credentials.issuing')
                : t('integrations.credentials.issue')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <ApiErrorText error={rotate.error} />
      <ApiErrorText error={revoke.error} />

      {list.isPending ? (
        <Text accessibilityRole="text">
          {t('integrations.credentials.loading')}
        </Text>
      ) : null}
      <ApiErrorText error={list.error} />
      {list.isSuccess && items.length === 0 ? (
        <Text accessibilityRole="text">
          {t('integrations.credentials.empty')}
        </Text>
      ) : null}

      {items.map((cred) => (
        <View
          key={cred.id}
          style={styles.row}
          testID={`credential-row-${cred.id}`}
        >
          <Text style={styles.rowTitle}>{cred.label}</Text>
          <Text style={styles.rowMeta}>{cred.keyId}</Text>
          <Text style={styles.rowMeta}>
            {credentialKindLabel(t, cred.kind as CredentialKind)} ·{' '}
            {roleLabel(t, cred.mappedRole)}
          </Text>
          <Text
            style={styles.rowStatus}
            accessibilityRole="text"
            testID={`credential-status-${cred.id}`}
          >
            {credentialStatusLabel(t, cred.status as CredentialStatus)}
          </Text>
          <Text style={styles.rowMeta}>
            {cred.lastUsedAt !== null
              ? t('integrations.credentials.lastUsed', {
                  time: formatDateTime(cred.lastUsedAt, i18n.language),
                })
              : t('integrations.credentials.never')}
          </Text>
          {canManage ? (
            <View style={styles.rowActions}>
              <Pressable
                style={styles.smallButtonOutline}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: cred.status !== 'ACTIVE' || rotate.isPending,
                }}
                disabled={cred.status !== 'ACTIVE' || rotate.isPending}
                onPress={() =>
                  rotate.mutate(cred.id, {
                    onSuccess: (fresh) => setIssued(fresh),
                  })
                }
                testID={`credential-rotate-${cred.id}`}
              >
                <Text style={styles.smallButtonOutlineText}>
                  {t('integrations.credentials.rotate')}
                </Text>
              </Pressable>
              <Pressable
                style={styles.smallButtonOutline}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: cred.status === 'REVOKED' || revoke.isPending,
                }}
                disabled={cred.status === 'REVOKED' || revoke.isPending}
                onPress={() => revoke.mutate(cred.id)}
                testID={`credential-revoke-${cred.id}`}
              >
                <Text style={styles.smallButtonOutlineText}>
                  {t('integrations.credentials.revoke')}
                </Text>
              </Pressable>
            </View>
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
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444' },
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
    marginTop: 8,
    gap: 1,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowMeta: { fontSize: 13, color: '#444' },
  rowStatus: { fontSize: 14, fontWeight: '600' },
  rowActions: { flexDirection: 'row', gap: 8, marginTop: 8 },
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
