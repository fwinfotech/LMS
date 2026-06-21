import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAuth, useSignOut } from '../../context/auth-context';
import { roleLabel } from '../../lib/labels';

/**
 * Feature 001 — account: org context display + switch (single active org at
 * MVP) and profile / sign-out, all reading the auth-context session. Signing
 * out ends the session server-side and clears the in-memory state; the root
 * navigator then swaps back to the Auth stack. Mirrors apps/web's account nav +
 * org context resolution.
 */
export function AccountScreen() {
  const { t } = useTranslation();
  const { session, org } = useAuth();
  const signOut = useSignOut();

  if (session === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('account.title')}
        </Text>
        <Text accessibilityRole="text">{t('account.signInRequired')}</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('account.title')}
      </Text>

      <Text style={styles.status} accessibilityRole="text">
        {t('account.signedInAs', { name: session.account.displayName })}
      </Text>

      <Text style={styles.label}>{t('account.email')}</Text>
      <Text style={styles.value}>{session.account.email}</Text>

      <Text style={styles.label}>{t('account.orgLabel')}</Text>
      {org === null ? (
        <Text style={styles.value} accessibilityRole="text">
          {t('account.noOrg')}
        </Text>
      ) : (
        <>
          <Text style={styles.value}>{org.orgId}</Text>
          <Text style={styles.label}>{t('account.roleLabel')}</Text>
          <Text style={styles.value}>{roleLabel(t, org.role)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: true }}
            disabled
            style={[styles.button, styles.buttonDisabled]}
          >
            <Text style={styles.buttonTextMuted}>{t('account.switchOrg')}</Text>
          </Pressable>
          <Text style={styles.hint}>{t('account.switchOrgHint')}</Text>
        </>
      )}

      <Pressable
        style={styles.signoutButton}
        accessibilityRole="button"
        accessibilityState={{ disabled: signOut.isPending }}
        disabled={signOut.isPending}
        onPress={() => signOut.mutate()}
      >
        <Text style={styles.buttonText}>{t('common.signout')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    gap: 4,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
    marginBottom: 8,
  },
  status: {
    fontSize: 16,
    marginBottom: 8,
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
  hint: {
    fontSize: 13,
    color: '#666',
    marginTop: 4,
  },
  button: {
    marginTop: 12,
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonDisabled: {
    backgroundColor: '#e0e0e0',
  },
  buttonTextMuted: {
    color: '#888',
    fontSize: 15,
    fontWeight: '600',
  },
  signoutButton: {
    marginTop: 24,
    backgroundColor: '#b00020',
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
