import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { ScrollView, Text, View } from 'react-native';

/** Certificates (032): earned-credential list (data fetch wired to /v1/certificates as a follow-up). */
export const CertificatesScreen = () => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={s.card}>
        <Text style={{ fontSize: 16, fontWeight: '700', color: c.text }}>No certificates yet</Text>
        <Text style={{ marginTop: 4, color: c.muted }}>
          Complete a course to earn a verifiable certificate. It appears here for download and
          offline viewing.
        </Text>
      </View>
    </ScrollView>
  );
};
