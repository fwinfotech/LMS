import type { ReactNode } from 'react';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { useAuth } from '../auth/AuthProvider';
import {
  GradientBox,
  GRADIENTS,
  Icon,
  liftShadow,
  PrimaryButton,
  Screen,
  TextField,
  useColors,
} from '../ui';

/**
 * LMS sign-in (design import — Auth #1 "Login"). Drives the AuthProvider; on success the AuthGate swaps
 * to the authenticated tabs and the token flows to the api-client + offline fetchers + Meetings bridge.
 * Prefilled with the local demo account in dev builds for quick verification.
 */
export function LmsLogin(): ReactNode {
  const c = useColors('light');
  const { login, state } = useAuth();
  // Prefilled with the local demo account for dev verification (gate behind a build flag pre-launch).
  const [email, setEmail] = useState('demo@lumen.test');
  const [password, setPassword] = useState('DemoPassw0rd123');
  const [reveal, setReveal] = useState(false);

  const busy = state.status === 'authenticating';
  const error = state.status === 'error' ? state.error : null;

  return (
    <Screen edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 28,
          paddingTop: 36,
          paddingBottom: 28,
          flexGrow: 1,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Brand */}
        <View style={{ alignItems: 'center', gap: 18, marginTop: 18 }}>
          <GradientBox
            colors={GRADIENTS.brand}
            radius={18}
            style={[
              { width: 62, height: 62, alignItems: 'center', justifyContent: 'center' },
              liftShadow(c.primary),
            ]}
          >
            <Icon name="award" size={32} color="#fff" />
          </GradientBox>
          <Text style={{ fontSize: 30, fontWeight: '700', letterSpacing: -0.6, color: c.text }}>
            Femto LMS
          </Text>
        </View>

        <View style={{ alignItems: 'center', marginTop: 30 }}>
          <Text style={{ fontSize: 23, fontWeight: '700', letterSpacing: -0.3, color: c.text }}>
            Welcome back
          </Text>
          <Text style={{ fontSize: 14, color: c.muted, marginTop: 6 }}>
            Sign in to continue learning.
          </Text>
        </View>

        <View style={{ marginTop: 30, gap: 15 }}>
          <View>
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text, marginBottom: 7 }}>
              Email
            </Text>
            <TextField
              icon="mail"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoCorrect={false}
              placeholder="you@example.com"
            />
          </View>
          <View>
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text, marginBottom: 7 }}>
              Password
            </Text>
            <TextField
              icon="lock"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!reveal}
              placeholder="Password"
              right={
                <Pressable onPress={() => setReveal((v) => !v)} hitSlop={8}>
                  <Icon name="eye" size={19} color={reveal ? c.primary : c.faint} />
                </Pressable>
              }
            />
          </View>
          <Text style={{ textAlign: 'right', fontSize: 13, fontWeight: '700', color: c.primary }}>
            Forgot password?
          </Text>
        </View>

        {error !== null ? (
          <Text style={{ color: c.danger, fontSize: 13, marginTop: 14, fontWeight: '600' }}>
            {error}
          </Text>
        ) : null}

        <PrimaryButton
          label={busy ? 'Signing in…' : 'Sign in'}
          onPress={() => void login(email.trim(), password)}
          disabled={busy}
          style={{ marginTop: 24 }}
        />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginVertical: 20 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
          <Text style={{ fontSize: 12, color: c.faint, fontWeight: '600' }}>or</Text>
          <View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
        </View>

        <Pressable
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 11,
            backgroundColor: c.surface,
            borderColor: c.border,
            borderWidth: 1,
            borderRadius: 11,
            paddingVertical: 14,
          }}
        >
          <Icon name="link" size={19} color={c.text} />
          <Text style={{ fontWeight: '700', fontSize: 14.5, color: c.text }}>
            Continue with SSO
          </Text>
        </Pressable>

        <View style={{ flex: 1 }} />
        <Text style={{ textAlign: 'center', fontSize: 13.5, color: c.muted, marginTop: 28 }}>
          New to Femto LMS?{' '}
          <Text style={{ color: c.primary, fontWeight: '700' }}>Create account</Text>
        </Text>
      </ScrollView>
    </Screen>
  );
}
