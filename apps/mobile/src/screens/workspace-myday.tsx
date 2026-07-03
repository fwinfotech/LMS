import { type MyDaySections, readString } from '@repo/view-blocks';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { bucketMyDay, sampleWorkspaceTasks, toViewNodes } from '../lib/data/workspace';

/**
 * Workspace "My Day" (slice 214) — built on the tested workspace mapping pipeline (toViewNodes →
 * shared `myDay` bucketing, the exact logic novaflow-web/mobile use). LIVE NovaFlow data is BLOCKED on
 * the NovaFlow runtime base-url/auth (identity unification — a needs-human item); until that's wired
 * this renders the clearly-labelled sample source through the real pipeline.
 */
const now = Date.now();

const SECTIONS: ReadonlyArray<readonly [keyof MyDaySections, string]> = [
  ['overdue', 'Overdue'],
  ['today', 'Today'],
  ['upcoming', 'Upcoming'],
  ['noDate', 'No date'],
];

export function WorkspaceMyDayScreen(): ReactNode {
  const sections = bucketMyDay(toViewNodes(sampleWorkspaceTasks(now)), now);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>My Day</Text>
      <Text style={styles.sub}>Your NovaFlow tasks, bucketed by due date · sample data</Text>
      {SECTIONS.map(([key, label]) => (
        <View key={key} style={styles.section}>
          <Text style={styles.sectionTitle}>
            {label} · {sections[key].length}
          </Text>
          {sections[key].length === 0 ? (
            <Text style={styles.empty}>Nothing here</Text>
          ) : (
            sections[key].map((task) => (
              <View key={task.id} style={styles.card}>
                <Text style={styles.cardText}>{readString(task, 'title') ?? 'Untitled'}</Text>
              </View>
            ))
          )}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f4f4f6' },
  content: { padding: 20, gap: 16 },
  heading: { fontSize: 28, fontWeight: '700' },
  sub: { fontSize: 14, opacity: 0.6, marginTop: -8 },
  section: { gap: 8 },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    opacity: 0.55,
  },
  empty: { fontSize: 14, opacity: 0.4, fontStyle: 'italic' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  cardText: { fontSize: 16, fontWeight: '500' },
});
