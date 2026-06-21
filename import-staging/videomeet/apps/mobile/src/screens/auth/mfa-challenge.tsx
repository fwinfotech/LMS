import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMfaChallenge } from '../../context/auth-context';
import { ApiErrorText } from '../../components/api-error-text';

/**
 * Feature 001 — the second factor at sign-in: a 6-digit TOTP code or one unused
 * recovery code completes the session. Invalid codes surface as the typed
 * envelope. On success the auth-context session is set (the navigator switches).
 * Rendered in-place by the login screen once the password step branches to
 * `mfa_required`. Mirrors apps/web's MfaChallengePage.
 */
export function MfaChallenge({
  mfaToken,
  onBack,
}: {
  mfaToken: string;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const challenge = useMfaChallenge();
  const [mode, setMode] = useState<'totp' | 'recovery'>('totp');
  const [code, setCode] = useState('');

  const onSubmit = (): void => {
    const trimmed = code.trim();
    challenge.mutate(
      mode === 'totp'
        ? { mfaToken, code: trimmed }
        : { mfaToken, recoveryCode: trimmed },
    );
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.mfa.title')}
      </Text>
      <Text style={styles.intro}>{t('auth.mfa.intro')}</Text>

      <Text style={styles.label}>
        {mode === 'totp' ? t('auth.mfa.codeLabel') : t('auth.mfa.recoveryLabel')}
      </Text>
      <TextInput
        style={styles.input}
        accessibilityLabel={
          mode === 'totp' ? t('auth.mfa.codeLabel') : t('auth.mfa.recoveryLabel')
        }
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={mode === 'totp' ? 'number-pad' : 'default'}
        value={code}
        onChangeText={setCode}
      />

      <ApiErrorText error={challenge.error} />

      <Pressable
        style={styles.button}
        accessibilityRole="button"
        accessibilityState={{ disabled: challenge.isPending }}
        disabled={challenge.isPending}
        onPress={onSubmit}
      >
        <Text style={styles.buttonText}>{t('auth.mfa.submit')}</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setMode(mode === 'totp' ? 'recovery' : 'totp');
          setCode('');
          challenge.reset();
        }}
      >
        <Text style={styles.link}>
          {mode === 'totp'
            ? t('auth.mfa.useRecovery')
            : t('auth.mfa.useTotp')}
        </Text>
      </Pressable>

      <Pressable accessibilityRole="button" onPress={onBack}>
        <Text style={styles.link}>{t('auth.mfa.back')}</Text>
      </Pressable>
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
  intro: {
    fontSize: 15,
    marginBottom: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: '500',
    marginTop: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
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
  link: {
    color: '#1f6feb',
    fontSize: 15,
    marginTop: 12,
  },
});
