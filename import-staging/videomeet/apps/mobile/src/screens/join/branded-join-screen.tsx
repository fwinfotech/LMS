import { Image, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useRoute } from '@react-navigation/native';
import { usePublicBranding, brandingAssetUrl } from '../../hooks/use-branding';
import {
  BrandThemeProvider,
  useBrandTheme,
} from '../../context/brand-theme-context';
import { JoinEntryScreen } from './join-entry-screen';
import type { JoinStackParamList } from '../../navigation/types';

/**
 * Feature 017 — the branded join surface (US1-AS2/FR-009/FR-017). Resolves the
 * org's EFFECTIVE public branding from the join token (the `@Public()` resolve)
 * and wraps the join entry in the RN BrandThemeProvider so the join + session
 * surfaces render the org's AA-derived theme tokens (accessible contrast is
 * guaranteed upstream regardless of palette). The org logo + name head the
 * branded screen; when no branding is configured / not yet resolved, the SAFE
 * DEFAULT theme applies and the org chrome is omitted (FR-017). Mirrors apps/web's
 * branded join page (the same resolve feeds the join page AND the in-call chrome).
 */
type Route = RouteProp<JoinStackParamList, 'JoinEntry'>;

export function BrandedJoinScreen() {
  const route = useRoute<Route>();
  const token = route.params?.token ?? null;
  const branding = usePublicBranding(token);

  const tokens = branding.data?.appliedTheme.tokens ?? null;

  return (
    <BrandThemeProvider tokens={tokens}>
      <BrandedSurface
        organizationName={branding.data?.organizationName ?? null}
        logoUrl={branding.data?.logoUrl ?? null}
        showLogo={branding.data?.joinPageConfig.showLogo ?? false}
        whiteLabel={branding.data?.whiteLabel ?? false}
      >
        <JoinEntryScreen />
      </BrandedSurface>
    </BrandThemeProvider>
  );
}

/** The themed wrapper: applies the surface token + heads the screen with branding. */
function BrandedSurface({
  organizationName,
  logoUrl,
  showLogo,
  whiteLabel,
  children,
}: {
  organizationName: string | null;
  logoUrl: string | null;
  showLogo: boolean;
  whiteLabel: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { tokens, branded } = useBrandTheme();

  return (
    <View style={[styles.root, { backgroundColor: tokens.surface }]}>
      {branded && organizationName !== null ? (
        <View style={styles.header}>
          {showLogo && logoUrl !== null ? (
            <Image
              style={styles.logo}
              source={{ uri: brandingAssetUrl(logoUrl) }}
              accessibilityRole="image"
              accessibilityLabel={t('branding.join.logoAlt', {
                org: organizationName,
              })}
              resizeMode="contain"
            />
          ) : null}
          <Text
            style={[styles.orgName, { color: tokens.onSurface }]}
            accessibilityRole="header"
          >
            {organizationName}
          </Text>
        </View>
      ) : null}

      <View style={styles.body}>{children}</View>

      {!whiteLabel ? (
        <Text
          style={[styles.poweredBy, { color: tokens.onSurface }]}
          accessibilityRole="text"
        >
          {t('branding.join.poweredBy')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    paddingTop: 24,
    paddingHorizontal: 24,
    alignItems: 'center',
    gap: 8,
  },
  logo: { width: 120, height: 48 },
  orgName: { fontSize: 18, fontWeight: '600' },
  body: { flex: 1 },
  poweredBy: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 12,
    opacity: 0.8,
  },
});
