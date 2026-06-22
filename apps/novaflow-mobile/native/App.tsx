/**
 * React Native app shell (reference wiring) — NOT part of the static gate.
 *
 * Imports `react-native`, which needs Metro + Xcode/Android SDK to build; the CI gate has no native
 * toolchain, so `native/` is excluded from tsconfig/eslint/build. The TESTED mobile core lives in
 * `../src` (SyncEngine, AsyncStorage adapter, myDay, optimistic merge) and is fully gated + node-tested.
 * This is a multi-screen shell (My Day · Board · Capture) wired straight to that core. See ./README.md.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MemoryAuthProvider, NovaFlowClient, type QueuedMutation } from '@repo/novaflow-api-client';
import { buildKanban, myDay, type ViewNode } from '@repo/view-blocks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, SafeAreaView, ScrollView, Text, TextInput, View } from 'react-native';

import { AsyncStorageKeyValueStore, mergeTasks, type OptimisticTask, SyncEngine } from '../src';

const API_URL = 'http://localhost:3100';
const TABS = ['My Day', 'Board', 'Capture'] as const;
type Tab = (typeof TABS)[number];
const STATUSES = ['open', 'in_progress', 'blocked', 'done'];

const title = (n: ViewNode): string => (typeof n.properties.title === 'string' ? n.properties.title : '(untitled)');

export default function App() {
  const engine = useMemo(() => {
    const auth = new MemoryAuthProvider({
      accountId: '11111111-1111-1111-1111-111111111111',
      workspaceId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      role: 'org_owner',
    });
    const client = new NovaFlowClient({ baseUrl: API_URL, auth });
    return { client, sync: new SyncEngine(client, { store: new AsyncStorageKeyValueStore(AsyncStorage) }) };
  }, []);

  const [tab, setTab] = useState<Tab>('My Day');
  const [server, setServer] = useState<ViewNode[]>([]);
  const [pending, setPending] = useState<QueuedMutation[]>([]);

  const refresh = useCallback(async () => {
    try {
      const result = await engine.client.query('tasks');
      if (result.kind === 'nodes') setServer(result.nodes);
    } catch {
      /* offline: keep last server snapshot */
    }
    setPending(await engine.sync.pendingMutations());
  }, [engine]);

  useEffect(() => {
    void refresh();
    const unsub = engine.sync.subscribe(() => void refresh());
    return unsub;
  }, [engine, refresh]);

  // Optimistic: queued offline creates render immediately, deduped once the server confirms them.
  const tasks: OptimisticTask[] = useMemo(() => mergeTasks(server, pending), [server, pending]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#0f1115' }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 16 }}>
        <Text style={{ color: '#e6e9ef', fontSize: 20, fontWeight: '700' }}>NovaFlow</Text>
        <Text style={{ color: pending.length ? '#d9a441' : '#4caf78' }}>{pending.length ? `${pending.length} pending` : 'synced'}</Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16 }}>
        {TABS.map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8, backgroundColor: tab === t ? '#5b8cff' : '#171a21' }}>
            <Text style={{ color: tab === t ? '#fff' : '#9aa3b2' }}>{t}</Text>
          </Pressable>
        ))}
      </View>

      <View style={{ flex: 1, padding: 16 }}>
        {tab === 'My Day' && <MyDayScreen tasks={tasks} />}
        {tab === 'Board' && <BoardScreen tasks={tasks} />}
        {tab === 'Capture' && <CaptureScreen onAdd={(t) => engine.sync.createTask({ title: t, status: 'open', due: new Date().toISOString() })} />}
      </View>
    </SafeAreaView>
  );
}

function TaskRow({ task }: { task: OptimisticTask }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
      <Text style={{ color: '#e6e9ef', flex: 1 }}>{title(task)}</Text>
      {task.pending && <Text style={{ color: '#d9a441', fontSize: 11 }}>pending</Text>}
    </View>
  );
}

function MyDayScreen({ tasks }: { tasks: OptimisticTask[] }) {
  const sections = myDay(tasks, Date.now());
  const groups: Array<[string, OptimisticTask[]]> = [
    ['Overdue', sections.overdue as OptimisticTask[]],
    ['Today', sections.today as OptimisticTask[]],
    ['Upcoming', sections.upcoming as OptimisticTask[]],
    ['No date', sections.noDate as OptimisticTask[]],
  ];
  return (
    <ScrollView>
      {groups.map(([label, items]) => (
        <View key={label} style={{ marginBottom: 12 }}>
          <Text style={{ color: '#9aa3b2', fontSize: 12, marginBottom: 4 }}>
            {label} ({items.length})
          </Text>
          {items.map((t) => (
            <TaskRow key={t.id} task={t} />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function BoardScreen({ tasks }: { tasks: OptimisticTask[] }) {
  const view = buildKanban(tasks, { groupBy: 'status', columns: STATUSES });
  return (
    <ScrollView horizontal>
      {view.columns.map((col) => (
        <View key={col.key} style={{ width: 200, marginRight: 12 }}>
          <Text style={{ color: '#9aa3b2', fontWeight: '600', marginBottom: 6 }}>
            {col.label} ({col.cards.length})
          </Text>
          {col.cards.map((c) => (
            <View key={c.id} style={{ backgroundColor: '#1e222b', borderRadius: 8, padding: 8, marginBottom: 6 }}>
              <Text style={{ color: '#e6e9ef' }}>{title(c)}</Text>
            </View>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function CaptureScreen({ onAdd }: { onAdd: (title: string) => Promise<unknown> }) {
  const [value, setValue] = useState('');
  return (
    <View style={{ gap: 12 }}>
      <TextInput
        value={value}
        onChangeText={setValue}
        placeholder="Capture a task — works offline"
        placeholderTextColor="#9aa3b2"
        style={{ color: '#e6e9ef', borderWidth: 1, borderColor: '#2a2f3a', borderRadius: 8, padding: 12 }}
      />
      <Pressable
        onPress={() => {
          if (value) {
            void onAdd(value);
            setValue('');
          }
        }}
        style={{ backgroundColor: '#5b8cff', borderRadius: 8, padding: 12, alignItems: 'center' }}
      >
        <Text style={{ color: '#fff' }}>Add task</Text>
      </Pressable>
    </View>
  );
}
