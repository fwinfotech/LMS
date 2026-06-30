import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from './icons';
import { useColors } from './kit';

/** Tab glyphs matching the design's bottom bar (Learn / Meetings / Workspace). */
const TAB_ICON: Record<string, IconName> = {
  Learn: 'cap',
  Meetings: 'video',
  Workspace: 'grid',
};

/**
 * Root routes (per tab stack) that show the bottom bar. The design only shows the tab bar on these
 * top-level surfaces; pushed detail/flow screens (course player, in-call, prejoin…) hide it.
 */
const SHOW_TAB_BAR = new Set(['Home', 'Catalog', 'MeetingsHome', 'Records', 'Workspace']);

/**
 * Custom bottom tab bar (design import): a surface bar with a hairline top border and the three product
 * pillars. The active pillar is indigo, inactive are faint — matching every tabbed screen in the handoff.
 * Hidden on non-root screens so detail/flow surfaces with their own bottom bars don't collide.
 */
export function LumenTabBar({ state, navigation }: BottomTabBarProps): ReactNode {
  const c = useColors('light');
  const insets = useSafeAreaInsets();

  // Hide the bar only when we KNOW the active tab's nested stack is on a non-root screen. Before the
  // nested navigator mounts its state is undefined — that's always an initial root, so keep the bar.
  const active = state.routes[state.index];
  const nested = active?.state as { index: number; routes: { name: string }[] } | undefined;
  if (nested) {
    const focused = nested.routes[nested.index]?.name;
    if (focused !== undefined && !SHOW_TAB_BAR.has(focused)) return null;
  }

  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: c.surface,
        borderTopWidth: 1,
        borderTopColor: c.border,
        paddingTop: 10,
        paddingBottom: Math.max(insets.bottom, 12),
        paddingHorizontal: 12,
        shadowColor: '#141a2d',
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: -6 },
        elevation: 12,
      }}
    >
      {state.routes.map((route, index) => {
        const focused = state.index === index;
        const color = focused ? c.primary : c.faint;
        const onPress = (): void => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
        };
        return (
          <Pressable
            key={route.key}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityState={focused ? { selected: true } : {}}
            style={{ flex: 1, alignItems: 'center', gap: 5 }}
          >
            <Icon name={TAB_ICON[route.name] ?? 'grid'} size={24} color={color} strokeWidth={1.9} />
            <Text style={{ fontSize: 11, fontWeight: focused ? '700' : '600', color }}>
              {route.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
