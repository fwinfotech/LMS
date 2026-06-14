import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@repo/shared';
import { useSignIn } from '../../context/auth-context';
import { ApiErrorText, FieldErrorText } from '../../components/api-error-text';
import { MfaChallenge } from './mfa-challenge';

/**
 * Feature 001 — sign-in (email/password) with a TOTP MFA challenge step. The
 * password step is RHF + Zod; an MFA-enrolled account branches to the in-place
 * MFA challenge carrying the short-lived challenge token. On success the
 * auth-context session is set and the root navigator swaps to the signed-in
 * stack. Mirrors apps/web's SignInPage + MfaChallengePage. WCAG: every control
 * labelled, errors announced via live regions.
 */

const signinSchema = z.object({
  email: z.email({ message: 'invalid_email' }),
  password: z.string().min(1, { message: 'required' }),
});

type SignInFormValues = z.infer<typeof signinSchema>;

export function LoginScreen() {
  const { t } = useTranslation();
  const signIn = useSignIn();
  const [mfaToken, setMfaToken] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<SignInFormValues>({
    resolver: zodResolver(signinSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = handleSubmit((values) => {
    signIn.mutate(values, {
      onSuccess: (result) => {
        if (result.status === 'mfa_required') {
          setMfaToken(result.mfaToken);
        }
        // status 'ok' sets the session; the navigator switches automatically.
      },
    });
  });

  if (mfaToken !== null) {
    return (
      <MfaChallenge mfaToken={mfaToken} onBack={() => setMfaToken(null)} />
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.title')}
      </Text>
      <Text style={styles.subtitle}>{t('auth.subtitle')}</Text>

      <Text style={styles.label}>{t('auth.email')}</Text>
      <Controller
        control={control}
        name="email"
        render={({ field: { onChange, onBlur, value } }) => (
          <TextInput
            style={styles.input}
            placeholder={t('auth.email')}
            accessibilityLabel={t('auth.email')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
      />
      <FieldErrorText message={errors.email?.message} />

      <Text style={styles.label}>{t('auth.password')}</Text>
      <Controller
        control={control}
        name="password"
        render={({ field: { onChange, onBlur, value } }) => (
          <TextInput
            style={styles.input}
            placeholder={t('auth.password')}
            accessibilityLabel={t('auth.password')}
            secureTextEntry
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
      />
      <FieldErrorText message={errors.password?.message} />

      <ApiErrorText error={signIn.error} />

      <Pressable
        style={styles.button}
        accessibilityRole="button"
        accessibilityState={{ disabled: signIn.isPending }}
        disabled={signIn.isPending}
        onPress={onSubmit}
      >
        <Text style={styles.buttonText}>{t('auth.submit')}</Text>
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
  subtitle: {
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
});
