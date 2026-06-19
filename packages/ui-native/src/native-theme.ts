import { type ColorTokens, darkColors, lightColors, radii, type Theme } from '@repo/design-tokens';

/** Native token bridge (Art. XVI, single source). */
export const nativeTheme = (theme: Theme): ColorTokens =>
  theme === 'dark' ? darkColors : lightColors;

/**
 * Token-derived style atoms (RN StyleSheet-shaped, framework-free) realizing the design handoff's
 * mobile language (docs/design-spec.md §5). Exact fonts (Plus Jakarta Sans / Space Grotesk) require
 * bundling TTFs natively — a follow-up; sizes/weights/colors match the spec on the system font.
 */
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
      alignItems: 'center' as const,
    },
    buttonPrimaryLabel: { color: c.onPrimary, fontWeight: '700' as const },

    // --- handoff mobile atoms (design-spec §5) ---
    heroCard: { backgroundColor: c.primary, borderRadius: radii.xl, padding: 18 },
    heroEyebrow: {
      color: '#fff',
      opacity: 0.85,
      fontSize: 11,
      fontWeight: '700' as const,
      letterSpacing: 1,
    },
    heroTitle: { color: '#fff', fontSize: 16, fontWeight: '800' as const, marginTop: 7 },
    heroSub: { color: '#fff', opacity: 0.9, fontSize: 13, marginTop: 3 },
    whiteButton: {
      backgroundColor: '#fff',
      borderRadius: radii.md,
      paddingVertical: 11,
      alignItems: 'center' as const,
      marginTop: 16,
    },
    whiteButtonLabel: { color: c.primary, fontWeight: '700' as const, fontSize: 13.5 },
    rowCard: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radii.lg,
      padding: 14,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 12,
    },
    iconTile: (color: string) => ({
      width: 38,
      height: 38,
      borderRadius: radii.md,
      backgroundColor: color,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    }),
    iconTileLabel: { color: '#fff', fontWeight: '800' as const, fontSize: 16 },
    sectionTitle: { fontSize: 14, fontWeight: '800' as const, color: c.text },
    rowTitle: { fontSize: 15, fontWeight: '700' as const, color: c.text },
    rowSub: { fontSize: 12, color: c.faint, marginTop: 2 },
    chevron: { color: c.faint, fontSize: 22, fontWeight: '300' as const },
    avatar: (color: string) => ({
      width: 44,
      height: 44,
      borderRadius: 12,
      backgroundColor: color,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    }),
    avatarLabel: { color: '#fff', fontWeight: '800' as const, fontSize: 16 },
    iconButton: {
      width: 38,
      height: 38,
      borderRadius: radii.md,
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    },
  };
};
