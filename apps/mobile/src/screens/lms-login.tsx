import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useAuth } from '../auth/AuthProvider';

/**
 * LMS sign-in for the unified Lumen mobile app. Drives the AuthProvider; on success the AuthGate swaps
 * to the authenticated tabs and the token flows to the api-client + offline fetchers + Meetings bridge.
 * Prefilled with the local demo account in dev builds for quick verification.
 */
export function LmsLogin(): ReactNode {
  const { login, state } = useAuth();
  // Prefilled with the local demo account for dev verification (gate behind a build flag pre-launch).
  const [email, setEmail] = useState('demo@lumen.test');
  const [password, setPassword] = useState('DemoPassw0rd123');

  const busy = state.status === 'authenticating';
  const error = state.status === 'error' ? state.error : null;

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
        onPress={() => void login(email.trim(), password)}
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
