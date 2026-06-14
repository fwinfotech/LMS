import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

/**
 * Placeholder Home screen. Establishes the screen pattern (i18n strings,
 * StyleSheet, accessible roles) that per-feature screens reuse in later
 * batches. No business logic yet.
 */
export function HomeScreen() {
  const { t } = useTranslation();
  return (
    <View style={styles.container} accessibilityRole="summary">
      <Text style={styles.title} accessibilityRole="header">
        {t('home.welcome')}
      </Text>
      <Text style={styles.body}>{t('home.description')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  body: {
    fontSize: 15,
    textAlign: 'center',
  },
});
