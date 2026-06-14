import { type ColorTokens, darkColors, lightColors, radii, type Theme } from '@repo/design-tokens';

/** Native token bridge (Art. XVI, single source). Concrete RN components land with feature 032. */
export const nativeTheme = (theme: Theme): ColorTokens =>
  theme === 'dark' ? darkColors : lightColors;

/** Token-derived style objects (RN StyleSheet-shaped, framework-free) for native components. */
export const nativeStyles = (theme: Theme) => {
  const c = nativeTheme(theme);
  return {
    screen: { flex: 1, backgroundColor: c.bg },
    card: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radii.lg,
      padding: 16,
    },
    buttonPrimary: {
      backgroundColor: c.primary,
      borderRadius: radii.md,
      paddingVertical: 12,
      paddingHorizontal: 16,
    },
    buttonPrimaryLabel: { color: c.onPrimary, fontWeight: '700' as const },
  };
};
