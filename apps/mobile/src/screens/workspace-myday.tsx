import { myDay, type MyDaySections, readString, type ViewNode } from '@repo/view-blocks';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

/**
 * Workspace "My Day" (mobile fold M4) — a real NovaFlow workspace surface for the unified Lumen mobile
 * app, built on the SHARED @repo/view-blocks `myDay` bucketing (the exact pure logic novaflow-web and
 * novaflow-mobile use). Net-new UI: novaflow-mobile is logic-only (no screens), so there was nothing to
 * fold — this renders that logic. Sample tasks today; live workspace data flows in once the mobile
 * workspace client is wired to the backend (the NovaFlow runtime, like the web WorkspaceBridge).
 */
const DAY_MS = 86_400_000;
const now = Date.now();

const SAMPLE_TASKS: ViewNode[] = [
  {
    id: 't1',
    type: 'task',
    properties: { title: 'Submit Q2 grade report', due: new Date(now - DAY_MS).toISOString() },
  },
  {
    id: 't2',
    type: 'task',
    properties: { title: 'Review cohort feedback', due: new Date(now).toISOString() },
  },
  {
    id: 't3',
    type: 'task',
    properties: { title: 'Plan the next module', due: new Date(now + 3 * DAY_MS).toISOString() },
  },
  { id: 't4', type: 'task', properties: { title: 'Refactor the quiz engine (backlog)' } },
];

const SECTIONS: ReadonlyArray<readonly [keyof MyDaySections, string]> = [
  ['overdue', 'Overdue'],
  ['today', 'Today'],
  ['upcoming', 'Upcoming'],
  ['noDate', 'No date'],
];

export function WorkspaceMyDayScreen(): ReactNode {
  const sections = myDay(SAMPLE_TASKS, now);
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
