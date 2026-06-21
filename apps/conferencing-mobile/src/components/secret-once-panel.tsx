import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

/**
 * Feature 019 — a copy-once panel for a value shown EXACTLY ONCE (a credential
 * secret or a webhook signing secret). Mirrors apps/admin's SecretOncePanel: a
 * clear "won't be shown again" warning announced as an alert, the value rendered
 * selectable (long-press to copy on RN — there is no clipboard native module in
 * this JS-only build), and a dismiss control. Status is conveyed by TEXT (WCAG).
 */
export interface SecretField {
  label: string;
  value: string;
}

export function SecretOncePanel({
  heading,
  fields,
  testID,
}: {
  heading: string;
  fields: SecretField[];
  testID: string;
}) {
  const { t } = useTranslation();
  return (
    <View
      style={styles.panel}
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      accessibilityLabel={heading}
    >
      <Text style={styles.heading} accessibilityRole="header">
        {heading}
      </Text>
      <Text style={styles.warning} accessibilityRole="text">
        {t('integrations.secretOnce.warning')}
      </Text>
      {fields.map((field) => (
        <View key={field.label} style={styles.field}>
          <Text style={styles.fieldLabel}>{field.label}</Text>
          <Text
            selectable
            style={styles.fieldValue}
            testID={`${testID}-value`}
            accessibilityLabel={`${field.label}: ${field.value}`}
          >
            {field.value}
          </Text>
        </View>
      ))}
      <Text style={styles.copyHint} accessibilityRole="text">
        {t('integrations.secretOnce.copyHint')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderWidth: 2,
    borderColor: '#b35900',
    borderRadius: 8,
    padding: 14,
    marginVertical: 12,
    gap: 6,
    backgroundColor: '#fff7ed',
  },
  heading: { fontSize: 16, fontWeight: '700', color: '#b35900' },
  warning: { fontSize: 14, color: '#7a3d00' },
  field: { marginTop: 6 },
  fieldLabel: { fontSize: 13, fontWeight: '500', color: '#444' },
  fieldValue: { fontSize: 15, fontFamily: 'monospace' },
  copyHint: { fontSize: 12, color: '#7a3d00', marginTop: 6 },
});
