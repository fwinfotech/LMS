import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useRoute } from '@react-navigation/native';
import { useAuth } from '../../context/auth-context';
import {
  useAcceptInvitation,
  useInvitationPreview,
} from '../../hooks/use-invite';
import { ApiErrorText } from '../../components/api-error-text';
import { formatDateTime } from '../../lib/app-config';
import { roleLabel } from '../../lib/labels';
import type { AuthStackParamList } from '../../navigation/types';

/**
 * Feature 001 — accept-invite. Opened from an invitation deep link (the token
 * rides the route params) or by pasting the token. The preview is public; the
 * accept requires the signed-in invited account. On a successful accept the
 * in-memory session adopts the new membership (single active org at MVP).
 * Mirrors apps/web's InviteAcceptPage. WCAG: labelled input, announced states.
 */
export function AcceptInviteScreen() {
  const { t, i18n } = useTranslation();
  const route = useRoute<RouteProp<AuthStackParamList, 'AcceptInvite'>>();
  const { signedIn } = useAuth();

  const [tokenInput, setTokenInput] = useState(route.params?.token ?? '');
  const [activeToken, setActiveToken] = useState<string | null>(
    route.params?.token ?? null,
  );

  const preview = useInvitationPreview(activeToken);
  const accept = useAcceptInvitation();

  if (accept.isSuccess) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('invite.title')}
        </Text>
        <Text style={styles.status} accessibilityRole="text">
          {t('invite.success', {
            org: accept.data.organization.name,
            role: roleLabel(t, accept.data.membership.role),
          })}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('invite.title')}
      </Text>

      {activeToken === null ? (
        <>
          <Text style={styles.label}>{t('invite.tokenLabel')}</Text>
          <TextInput
            style={styles.input}
            placeholder={t('invite.enterToken')}
            accessibilityLabel={t('invite.tokenLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            value={tokenInput}
            onChangeText={setTokenInput}
          />
          <Pressable
            style={styles.button}
            accessibilityRole="button"
            accessibilityState={{ disabled: tokenInput.trim() === '' }}
            disabled={tokenInput.trim() === ''}
            onPress={() => setActiveToken(tokenInput.trim())}
          >
            <Text style={styles.buttonText}>{t('invite.preview')}</Text>
          </Pressable>
        </>
      ) : null}

      {preview.isPending && activeToken !== null ? (
        <Text accessibilityRole="text">{t('common.loading')}</Text>
      ) : null}
      <ApiErrorText error={preview.error} />

      {preview.isSuccess ? (
        <View style={styles.card}>
          <Text style={styles.label}>{t('invite.orgLabel')}</Text>
          <Text style={styles.value}>{preview.data.organizationName}</Text>
          <Text style={styles.label}>{t('invite.roleLabel')}</Text>
          <Text style={styles.value}>{roleLabel(t, preview.data.role)}</Text>
          <Text style={styles.label}>{t('invite.emailLabel')}</Text>
          <Text style={styles.value}>{preview.data.email}</Text>
          <Text style={styles.label}>{t('invite.expiresLabel')}</Text>
          <Text style={styles.value}>
            {formatDateTime(preview.data.expiresAt, i18n.language)}
          </Text>

          <ApiErrorText error={accept.error} />

          {signedIn ? (
            <Pressable
              style={styles.button}
              accessibilityRole="button"
              accessibilityState={{ disabled: accept.isPending }}
              disabled={accept.isPending}
              onPress={() => {
                if (activeToken !== null) accept.mutate(activeToken);
              }}
            >
              <Text style={styles.buttonText}>
                {accept.isPending ? t('invite.accepting') : t('invite.accept')}
              </Text>
            </Pressable>
          ) : (
            <Text style={styles.status} accessibilityRole="text">
              {t('invite.signinFirst')}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  card: {
    gap: 4,
    marginTop: 12,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    marginTop: 8,
    color: '#444',
  },
  value: {
    fontSize: 16,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
  status: {
    fontSize: 15,
    marginTop: 8,
  },
  button: {
    marginTop: 16,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
});
