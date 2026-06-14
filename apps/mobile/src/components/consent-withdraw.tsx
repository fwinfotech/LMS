import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  useRequiredConsent,
  useWithdrawConsent,
  type RequiredConsentItemDto,
} from '../hooks/use-consent';

/**
 * Feature 012 — the in-session consent-withdrawal affordance (DPDP). The subject
 * may withdraw consent for any policy they currently hold. Withdrawal applies
 * GOING FORWARD — the prior acceptance is retained as an immutable record, and
 * new consent-gated actions are blocked until they accept again. A confirmation
 * guards the action; the resulting state is announced. Mirrors apps/web's
 * ConsentWithdraw. Server-authoritative — the per-action gates enforce the
 * effect; the client only records the decision.
 */
export function ConsentWithdraw({
  meetingId,
  sessionToken,
}: {
  meetingId: string;
  sessionToken: string | null;
}) {
  const { t } = useTranslation();
  const required = useRequiredConsent(sessionToken, meetingId, {
    enabled: sessionToken !== null,
  });
  const withdraw = useWithdrawConsent(meetingId);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [withdrawn, setWithdrawn] = useState(false);

  if (sessionToken === null) return null;

  const accepted: RequiredConsentItemDto[] = (required.data?.items ?? []).filter(
    (item) => item.standing === 'ACCEPTED',
  );

  if (accepted.length === 0 && !withdrawn) return null;

  const onConfirm = (policyId: string): void => {
    withdraw.mutate(
      { sessionToken, policyId },
      {
        onSuccess: () => {
          setConfirming(null);
          setWithdrawn(true);
        },
      },
    );
  };

  return (
    <View style={styles.container} accessibilityLabel={t('consent.withdraw.action')}>
      {withdrawn ? (
        <Text style={styles.status} accessibilityRole="text">
          {t('consent.withdraw.withdrawn')}
        </Text>
      ) : null}

      {accepted.map((item) => (
        <View key={item.policyId} style={styles.item}>
          {confirming === item.policyId ? (
            <View accessibilityViewIsModal>
              <Text style={styles.body}>{t('consent.withdraw.confirmBody')}</Text>
              <Pressable
                style={styles.dangerButton}
                accessibilityRole="button"
                accessibilityState={{ disabled: withdraw.isPending }}
                disabled={withdraw.isPending}
                onPress={() => onConfirm(item.policyId)}
              >
                <Text style={styles.dangerButtonText}>
                  {withdraw.isPending
                    ? t('consent.withdraw.withdrawing')
                    : t('consent.withdraw.confirm')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: withdraw.isPending }}
                disabled={withdraw.isPending}
                onPress={() => setConfirming(null)}
              >
                <Text style={styles.link}>{t('consent.withdraw.cancel')}</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => setConfirming(item.policyId)}
            >
              <Text style={styles.link}>{t('consent.withdraw.action')}</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 16,
    gap: 8,
  },
  item: {
    gap: 8,
  },
  body: {
    fontSize: 14,
    color: '#444',
  },
  status: {
    fontSize: 15,
  },
  dangerButton: {
    marginTop: 8,
    backgroundColor: '#b00020',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  dangerButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  link: {
    color: '#1f6feb',
    fontSize: 15,
    marginTop: 8,
  },
});
