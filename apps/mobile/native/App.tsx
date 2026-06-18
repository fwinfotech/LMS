/**
 * React Native app shell (reference wiring) — NOT part of the static gate.
 *
 * This file imports `react-native`, which requires the Metro bundler + Xcode/Android SDK to build.
 * The CI gate has no native toolchain, so `native/` is excluded from `tsconfig`/`eslint`/`build`.
 * The TESTED mobile core lives in `../src` (SyncEngine, AsyncStorage adapter, My Day selector) and
 * is fully gated + node-tested. To run on a device: `pnpm add react react-native
 * @react-native-async-storage/async-storage`, scaffold the native projects, and point this entry at
 * the core below. See ./README.md.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MemoryAuthProvider, NovaFlowClient } from '@novaflow/api-client';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, SafeAreaView, Text, TextInput, View } from 'react-native';

import { AsyncStorageKeyValueStore, myDay, type MyDaySections, SyncEngine } from '../src';

const API_URL = 'http://localhost:3100';

export default function App() {
  const engine = useMemo(() => {
    const auth = new MemoryAuthProvider({
      accountId: '11111111-1111-1111-1111-111111111111',
      workspaceId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      role: 'org_owner',
    });
    const client = new NovaFlowClient({ baseUrl: API_URL, auth });
    return new SyncEngine(client, { store: new AsyncStorageKeyValueStore(AsyncStorage) });
  }, []);

  const [title, setTitle] = useState('');
  const [pending, setPending] = useState(0);
  const [sections, setSections] = useState<MyDaySections>({ overdue: [], today: [], upcoming: [], noDate: [] });

  const refresh = async () => setPending(await engine.pending());
  useEffect(() => {
    void refresh();
  });

  const add = async () => {
    if (!title) return;
    await engine.createTask({ title, status: 'open', due: new Date().toISOString() });
    setTitle('');
    setSections(myDay([], Date.now()));
    await refresh();
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#0f1115' }}>
      <View style={{ padding: 16 }}>
        <Text style={{ color: '#e6e9ef', fontSize: 22, fontWeight: '700' }}>NovaFlow · My Day</Text>
        <Text style={{ color: '#9aa3b2', marginTop: 4 }}>{pending} pending sync</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Quick add a task"
            placeholderTextColor="#9aa3b2"
            style={{ flex: 1, color: '#e6e9ef', borderWidth: 1, borderColor: '#2a2f3a', borderRadius: 8, padding: 10 }}
          />
          <Pressable onPress={add} style={{ backgroundColor: '#5b8cff', borderRadius: 8, paddingHorizontal: 16, justifyContent: 'center' }}>
            <Text style={{ color: '#fff' }}>Add</Text>
          </Pressable>
        </View>
        <FlatList
          style={{ marginTop: 16 }}
          data={sections.today}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <Text style={{ color: '#e6e9ef', paddingVertical: 6 }}>
              {typeof item.properties['title'] === 'string' ? item.properties['title'] : item.id}
            </Text>
          )}
        />
      </View>
    </SafeAreaView>
  );
}
