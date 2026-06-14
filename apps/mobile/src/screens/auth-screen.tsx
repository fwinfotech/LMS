import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

/**
 * Placeholder Auth (sign-in) screen. The real sign-in flow (useSignIn +
 * MFA branch from auth-context) is wired in a feature batch; this establishes
 * the screen shell + i18n labels. State is local-only for now.
 */
export function AuthScreen() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.title')}
      </Text>
      <Text style={styles.subtitle}>{t('auth.subtitle')}</Text>
      <TextInput
        style={styles.input}
        placeholder={t('auth.email')}
        accessibilityLabel={t('auth.email')}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder={t('auth.password')}
        accessibilityLabel={t('auth.password')}
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 15,
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
});
