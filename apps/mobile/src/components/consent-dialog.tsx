import { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../lib/api-error';
import {
  useAcceptConsent,
  useDeclineConsent,
  useRequiredConsent,
  type RequiredConsentItemDto,
} from '../hooks/use-consent';

/**
 * Feature 012 — the pre-join consent prompt (versioned policy; accept/decline).
 * Shown BEFORE a media token is requested when `useRequiredConsent` reports
 * `allSatisfied:false`. Non-dismissable until acknowledged (there is no close
 * affordance); an affirmative acknowledgment toggle must be on before Accept is
 * enabled. Decline holds the person in the lobby (a localized "consent required"
 * outcome) — still non-dismissable; they may reconsider. The required state is
 * conveyed by TEXT (a label + glyph), never color alone. Mirrors apps/web's
 * ConsentDialog. The server join gate is the non-bypassable backstop.
 */

/** Localized notice body: an org per-locale override if present, else fallback. */
function noticeBody(
  item: RequiredConsentItemDto,
  locale: string,
  fallback: string,
): string {
  const byLocale = item.bodyByLocale;
  if (byLocale !== null) {
    const base = locale.split('-')[0] ?? locale;
    const override = byLocale[locale] ?? byLocale[base];
    if (typeof override === 'string' && override.length > 0) return override;
  }
  return fallback;
}

export function ConsentDialog({
  sessionToken,
  meetingId,
  enabled = true,
  onAllSatisfied,
}: {
  sessionToken: string | null;
  meetingId: string;
  enabled?: boolean;
  /** Called when every required policy is accepted (proceed to media). */
  onAllSatisfied: () => void;
}) {
  const { t, i18n } = useTranslation();
  const required = useRequiredConsent(sessionToken, meetingId, { enabled });
  const accept = useAcceptConsent(meetingId);
  const decline = useDeclineConsent(meetingId);

  const [acknowledged, setAcknowledged] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = required.data?.items ?? [];
  const current = items.find((item) => item.standing === 'REQUIRED') ?? null;

  const allSatisfied = required.data?.allSatisfied === true;
  useEffect(() => {
    if (allSatisfied) onAllSatisfied();
  }, [allSatisfied, onAllSatisfied]);

  if (sessionToken === null || !enabled) return null;
  if (required.isLoading) {
    return (
      <Text style={styles.status} accessibilityRole="text">
        {t('consent.dialog.loading')}
      </Text>
    );
  }
  if (current === null) return null;

  if (declined) {
    return (
      <View style={styles.dialog} accessibilityViewIsModal>
        <Text style={styles.title} accessibilityRole="header">
          {t('consent.held.title')}
        </Text>
        <Text style={styles.body}>{t('consent.held.body')}</Text>
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          onPress={() => {
            setDeclined(false);
            setError(null);
            setAcknowledged(false);
          }}
        >
          <Text style={styles.secondaryButtonText}>
            {t('consent.held.reconsider')}
          </Text>
        </Pressable>
      </View>
    );
  }

  const onAccept = (): void => {
    if (!acknowledged) {
      setError(t('consent.dialog.acknowledgeRequired'));
      return;
    }
    setError(null);
    accept.mutate(
      { sessionToken, policyVersionId: current.requiredVersionId },
      {
        onError: (err) => {
          if (apiErrorCode(err) === 'CONSENT_VERSION_CONFLICT') {
            setError(t('consent.error.versionConflict'));
            void required.refetch();
          } else {
            setError(t('consent.error.generic'));
          }
        },
        onSuccess: (result) => {
          setAcknowledged(false);
          if (result.allSatisfied) onAllSatisfied();
        },
      },
    );
  };

  const onDecline = (): void => {
    setError(null);
    decline.mutate(
      { sessionToken, policyVersionId: current.requiredVersionId },
      {
        onError: () => setError(t('consent.error.generic')),
        onSuccess: () => setDeclined(true),
      },
    );
  };

  const busy = accept.isPending || decline.isPending;

  return (
    <View style={styles.dialog} accessibilityViewIsModal>
      <Text style={styles.title} accessibilityRole="header">
        {t('consent.dialog.title')}
      </Text>
      <Text style={styles.body}>{t('consent.dialog.intro')}</Text>

      <Text style={styles.required} accessibilityRole="text">
        <Text accessibilityElementsHidden>{'ⓘ '}</Text>
        {t('consent.dialog.versionLabel', { version: current.version })}
        {' — '}
        {t('consent.dialog.required')}
      </Text>
      <Text style={styles.noticeBody}>
        {noticeBody(current, i18n.language, t('consent.dialog.bodyFallback'))}
      </Text>

      <View style={styles.ackRow}>
        <Switch
          value={acknowledged}
          onValueChange={setAcknowledged}
          accessibilityLabel={t('consent.dialog.acknowledge')}
        />
        <Text style={styles.ackLabel}>{t('consent.dialog.acknowledge')}</Text>
      </View>

      {error !== null ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <Pressable
        style={[styles.button, !acknowledged ? styles.buttonDisabled : null]}
        accessibilityRole="button"
        accessibilityState={{ disabled: !acknowledged || busy }}
        disabled={!acknowledged || busy}
        onPress={onAccept}
      >
        <Text style={styles.buttonText}>
          {accept.isPending
            ? t('consent.dialog.accepting')
            : t('consent.dialog.accept')}
        </Text>
      </Pressable>
      <Pressable
        style={styles.secondaryButton}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onDecline}
      >
        <Text style={styles.secondaryButtonText}>
          {decline.isPending
            ? t('consent.dialog.declining')
            : t('consent.dialog.decline')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  dialog: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 12,
    padding: 16,
    gap: 8,
    backgroundColor: '#f5f8ff',
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
  },
  body: {
    fontSize: 15,
  },
  status: {
    fontSize: 15,
  },
  required: {
    fontSize: 14,
    fontWeight: '600',
    marginTop: 8,
  },
  noticeBody: {
    fontSize: 15,
    marginVertical: 6,
  },
  ackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
  },
  ackLabel: {
    flex: 1,
    fontSize: 15,
  },
  error: {
    color: '#b00020',
    fontSize: 14,
    marginTop: 6,
  },
  button: {
    marginTop: 12,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonDisabled: {
    backgroundColor: '#9bb8e6',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryButton: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1f6feb',
    fontSize: 15,
    fontWeight: '600',
  },
});
