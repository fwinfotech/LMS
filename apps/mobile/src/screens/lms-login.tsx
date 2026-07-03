import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { lmsLogin } from '../lib/lms-auth';

/**
 * LMS sign-in for the unified Lumen mobile app (mobile end-to-end). On success the token feeds the
 * Meetings tab's conferencing bridge (and a future Workspace runtime). Prefilled with the local demo
 * account for quick verification.
 */
export function LmsLogin(): ReactNode {
  const [email, setEmail] = useState('demo@lumen.test');
  const [password, setPassword] = useState('DemoPassw0rd123');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await lmsLogin(email.trim(), password);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.screen}>
      <Text style={styles.brand}>Lumen</Text>
      <Text style={styles.sub}>Sign in to continue</Text>
      <Text style={styles.label}>Email</Text>
      <TextInput
        style={styles.input}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoCorrect={false}
        placeholder="you@example.com"
      />
      <Text style={styles.label}>Password</Text>
      <TextInput
        style={styles.input}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        placeholder="Password"
      />
      {error !== null ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable
        style={[styles.button, busy && styles.buttonDisabled]}
        onPress={() => void submit()}
        disabled={busy}
        accessibilityRole="button"
      >
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Sign in</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', padding: 24, gap: 8, backgroundColor: '#fff' },
  brand: { fontSize: 34, fontWeight: '800' },
  sub: { fontSize: 16, opacity: 0.6, marginBottom: 16 },
  label: { fontSize: 13, fontWeight: '600', marginTop: 8, opacity: 0.7 },
  input: { borderWidth: 1, borderColor: '#d0d0d6', borderRadius: 10, padding: 14, fontSize: 16 },
  error: { color: '#c0322b', marginTop: 8 },
  button: {
    backgroundColor: '#3b5bff',
    borderRadius: 10,
    padding: 16,
    alignItems: 'center',
    marginTop: 20,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
