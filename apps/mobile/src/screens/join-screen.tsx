import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@repo/shared';

/**
 * Placeholder Join screen. Establishes the form pattern (React Hook Form + Zod
 * resolver) that per-feature forms reuse in later batches. The actual lobby/
 * admission flow is wired in a feature batch; this only validates input shape.
 */
const joinSchema = z.object({
  code: z.string().min(1),
});
type JoinForm = z.infer<typeof joinSchema>;

export function JoinScreen() {
  const { t } = useTranslation();
  const { control } = useForm<JoinForm>({
    resolver: zodResolver(joinSchema),
    defaultValues: { code: '' },
  });

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('join.title')}
      </Text>
      <Text style={styles.body}>{t('join.description')}</Text>
      <Controller
        control={control}
        name="code"
        render={({ field: { onChange, onBlur, value } }) => (
          <TextInput
            style={styles.input}
            placeholder={t('join.placeholder')}
            accessibilityLabel={t('join.placeholder')}
            autoCapitalize="none"
            autoCorrect={false}
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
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
  body: {
    fontSize: 15,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
});
