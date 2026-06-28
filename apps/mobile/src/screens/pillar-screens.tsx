import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

/** Shared placeholder for a not-yet-folded product pillar (mobile fold M2). */
function Pillar({ title, body }: { title: string; body: string }): ReactNode {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
    </View>
  );
}

/** Meetings pillar (VideoMeet) — the real conferencing screens fold in here (mobile fold M3). */
export function MeetingsScreen(): ReactNode {
  return (
    <Pillar
      title="Meetings"
      body="Your VideoMeet live classes and meetings will appear here in the unified Lumen app. The React Native version is now unified at 0.86 — the conferencing screens fold into this tab next."
    />
  );
}

/** Workspace pillar (NovaFlow) — built on the novaflow-mobile logic library (mobile fold M4). */
export function WorkspaceScreen(): ReactNode {
  return (
    <Pillar
      title="Workspace"
      body="Your NovaFlow boards, tasks, and docs will appear here. The mobile workspace UI is built on the novaflow-mobile offline/sync logic library."
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: '700' },
  body: { fontSize: 15, opacity: 0.7, textAlign: 'center', lineHeight: 22 },
});
