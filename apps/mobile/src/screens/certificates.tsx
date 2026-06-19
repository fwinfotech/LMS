import { nativeStyles, nativeTheme } from '@repo/ui-native';
import { ScrollView, Text, View } from 'react-native';

/** Certificates (036) — handoff styling; earned-credential list (data fetch to /v1/certificates = follow-up). */
export const CertificatesScreen = () => {
  const c = nativeTheme('light');
  const s = nativeStyles('light');
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <View
        style={{
          backgroundColor: c.successWeak,
          borderColor: c.success,
          borderWidth: 1,
          borderRadius: 16,
          padding: 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <View style={s.iconTile(c.success)}>
          <Text style={s.iconTileLabel}>★</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.success, fontSize: 14, fontWeight: '800' }}>Certificates</Text>
          <Text style={{ color: c.muted, fontSize: 12 }}>Verifiable · shareable to LinkedIn</Text>
        </View>
      </View>

      <View style={s.card}>
        <Text style={{ fontSize: 15, fontWeight: '700', color: c.text }}>No certificates yet</Text>
        <Text style={{ marginTop: 6, color: c.muted, fontSize: 13, lineHeight: 20 }}>
          Complete a course to earn a verifiable certificate. It appears here for download and
          offline viewing.
        </Text>
      </View>
    </ScrollView>
  );
};
