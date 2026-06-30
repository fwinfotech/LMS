import { type ColorTokens, radii, type Theme } from '@repo/design-tokens';
import { nativeTheme } from '@repo/ui-native';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { type Edge, SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Icon, type IconName } from './icons';

/**
 * Lumen mobile design kit (design import — "Lumen Mobile Screens").
 *
 * Token-driven RN primitives realizing the handoff: gradient surfaces, cards, pills, toggles, progress
 * bars, avatars and the custom bottom tab bar. Everything resolves colours through `@repo/design-tokens`
 * so light/dark stay a single source. Screens compose these instead of re-deriving raw styles.
 */

export type { Theme };
export const useColors = (theme: Theme = 'light'): ColorTokens => nativeTheme(theme);

// --- Screen container -------------------------------------------------------

/** Safe-area screen container (bg from tokens). `edges` defaults to the top notch only. */
export function Screen({
  children,
  theme = 'light',
  edges = ['top'],
  style,
  bg,
}: {
  children: ReactNode;
  theme?: Theme;
  edges?: readonly Edge[];
  style?: StyleProp<ViewStyle>;
  bg?: string;
}): ReactNode {
  const c = useColors(theme);
  return (
    <SafeAreaView edges={edges} style={[{ flex: 1, backgroundColor: bg ?? c.bg }, style]}>
      {children}
    </SafeAreaView>
  );
}

/** Gradient stop presets matching the design's named surfaces. */
export const GRADIENTS = {
  brand: ['#6366f1', '#4f46e5', '#0ea5e9'],
  hero: ['#4f46e5', '#6366f1'],
  course: ['#4f46e5', '#6366f1', '#0ea5e9'],
  sky: ['#0ea5e9', '#0284c7'],
  green: ['#15a34a', '#0f7a37'],
  program: ['#180059', '#4f46e5', '#6366f1'],
  live: ['#180059', '#4f46e5', '#0ea5e9'],
  heroDark: ['#818cf8', '#7c3aed'],
} as const;

export const cardShadow: ViewStyle = {
  shadowColor: '#141a2d',
  shadowOpacity: 0.05,
  shadowRadius: 3,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
};

export const liftShadow = (color: string): ViewStyle => ({
  shadowColor: color,
  shadowOpacity: 0.4,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 10 },
  elevation: 8,
});

// --- Gradient surface -------------------------------------------------------

type GradientVariant = 'diagonal' | 'vertical' | 'horizontal' | 'radial';

const COORDS: Record<Exclude<GradientVariant, 'radial'>, [string, string, string, string]> = {
  diagonal: ['0', '0', '1', '1'],
  vertical: ['0', '0', '0', '1'],
  horizontal: ['0', '0', '1', '0'],
};

/** A box whose background is a real gradient (linear or radial), with children layered on top. */
export function GradientBox({
  colors,
  variant = 'diagonal',
  radius = 0,
  locations,
  style,
  children,
}: {
  colors: readonly string[];
  variant?: GradientVariant;
  radius?: number;
  locations?: readonly number[];
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}): ReactNode {
  const id = useId().replace(/:/g, '');
  const stops = colors.map((color, i) => (
    <Stop key={i} offset={locations?.[i] ?? i / Math.max(1, colors.length - 1)} stopColor={color} />
  ));
  return (
    <View style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          {variant === 'radial' ? (
            <RadialGradient id={id} cx="50%" cy="35%" rx="75%" ry="75%">
              {stops}
            </RadialGradient>
          ) : (
            <LinearGradient
              id={id}
              x1={COORDS[variant][0]}
              y1={COORDS[variant][1]}
              x2={COORDS[variant][2]}
              y2={COORDS[variant][3]}
            >
              {stops}
            </LinearGradient>
          )}
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
      {children}
    </View>
  );
}

// --- Spinner ----------------------------------------------------------------

/** Rotating arc spinner (the design's `lspin` keyframe) — used for loading + in-progress states. */
export function Spinner({ size = 20, color }: { size?: number; color: string }): ReactNode {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 1100,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    anim.start();
    return () => anim.stop();
  }, [spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Icon name="loader" size={size} color={color} strokeWidth={1.9} />
    </Animated.View>
  );
}

// --- Card -------------------------------------------------------------------

export function Card({
  children,
  theme = 'light',
  style,
  onPress,
  inset = false,
  flat = false,
}: {
  children: ReactNode;
  theme?: Theme;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  inset?: boolean;
  flat?: boolean;
}): ReactNode {
  const c = useColors(theme);
  const base: ViewStyle = {
    backgroundColor: inset ? c.surface2 : c.surface,
    borderColor: c.border,
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: 14,
    ...(flat ? {} : cardShadow),
  };
  if (onPress) {
    return (
      <Pressable style={[base, style]} onPress={onPress}>
        {children}
      </Pressable>
    );
  }
  return <View style={[base, style]}>{children}</View>;
}

// --- Buttons ----------------------------------------------------------------

export function PrimaryButton({
  label,
  onPress,
  icon,
  theme = 'light',
  disabled = false,
  danger = false,
  style,
}: {
  label: string;
  onPress?: () => void;
  icon?: IconName;
  theme?: Theme;
  disabled?: boolean;
  danger?: boolean;
  style?: StyleProp<ViewStyle>;
}): ReactNode {
  const c = useColors(theme);
  const bg = danger ? c.danger : c.primary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={[
        {
          backgroundColor: bg,
          borderRadius: radii.md,
          paddingVertical: 15,
          paddingHorizontal: 16,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
          opacity: disabled ? 0.55 : 1,
        },
        liftShadow(bg),
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={18} color="#fff" /> : null}
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15.5 }}>{label}</Text>
    </Pressable>
  );
}

export function SecondaryButton({
  label,
  onPress,
  icon,
  theme = 'light',
  tone = 'surface',
  style,
}: {
  label: string;
  onPress?: () => void;
  icon?: IconName;
  theme?: Theme;
  tone?: 'surface' | 'primaryWeak' | 'inset';
  style?: StyleProp<ViewStyle>;
}): ReactNode {
  const c = useColors(theme);
  const bg = tone === 'primaryWeak' ? c.primaryWeak : tone === 'inset' ? c.inset : c.surface;
  const fg = tone === 'primaryWeak' ? c.primary : c.text;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={[
        {
          backgroundColor: bg,
          borderColor: tone === 'surface' ? c.border : 'transparent',
          borderWidth: tone === 'surface' ? 1 : 0,
          borderRadius: radii.md,
          paddingVertical: 14,
          paddingHorizontal: 16,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={16} color={fg} /> : null}
      <Text style={{ color: fg, fontWeight: '700', fontSize: 14.5 }}>{label}</Text>
    </Pressable>
  );
}

/** Square icon-only button tile (38×38 surface w/ border), as used in headers. */
export function IconButton({
  name,
  onPress,
  theme = 'light',
  size = 38,
  iconSize = 19,
  color,
}: {
  name: IconName;
  onPress?: () => void;
  theme?: Theme;
  size?: number;
  iconSize?: number;
  color?: string;
}): ReactNode {
  const c = useColors(theme);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={{
        width: size,
        height: size,
        borderRadius: radii.md,
        backgroundColor: c.surface,
        borderColor: c.border,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={iconSize} color={color ?? c.text} strokeWidth={1.95} />
    </Pressable>
  );
}

// --- Pills / chips / badges -------------------------------------------------

export function Chip({
  label,
  active = false,
  onPress,
  theme = 'light',
  small = false,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  theme?: Theme;
  small?: boolean;
}): ReactNode {
  const c = useColors(theme);
  return (
    <Pressable
      onPress={onPress}
      style={{
        backgroundColor: active ? c.primary : c.surface,
        borderColor: active ? c.primary : c.border,
        borderWidth: 1,
        borderRadius: radii.pill,
        paddingVertical: small ? 6 : 8,
        paddingHorizontal: small ? 13 : 15,
      }}
    >
      <Text
        style={{
          color: active ? '#fff' : c.muted,
          fontWeight: active ? '700' : '600',
          fontSize: small ? 12 : 13,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export type Tone = 'primary' | 'success' | 'warn' | 'danger' | 'accent' | 'neutral';

const toneColor = (c: ColorTokens, tone: Tone): { bg: string; fg: string } => {
  switch (tone) {
    case 'success':
      return { bg: c.successWeak, fg: c.success };
    case 'warn':
      return { bg: c.warnWeak, fg: c.warn };
    case 'danger':
      return { bg: c.dangerWeak, fg: c.danger };
    case 'accent':
      return { bg: c.accentWeak, fg: c.accent };
    case 'neutral':
      return { bg: c.inset, fg: c.muted };
    default:
      return { bg: c.primaryWeak, fg: c.primary };
  }
};

export function Badge({
  label,
  tone = 'primary',
  theme = 'light',
  dot = false,
}: {
  label: string;
  tone?: Tone;
  theme?: Theme;
  dot?: boolean;
}): ReactNode {
  const c = useColors(theme);
  const { bg, fg } = toneColor(c, tone);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        alignSelf: 'flex-start',
        backgroundColor: bg,
        borderRadius: radii.pill,
        paddingVertical: 5,
        paddingHorizontal: 11,
      }}
    >
      {dot ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: fg }} /> : null}
      <Text style={{ color: fg, fontWeight: '800', fontSize: 10.5 }}>{label}</Text>
    </View>
  );
}

// --- Progress ---------------------------------------------------------------

export function ProgressBar({
  value,
  theme = 'light',
  height = 7,
  fill,
  gradient,
  track,
}: {
  value: number; // 0..1 or 0..100
  theme?: Theme;
  height?: number;
  fill?: string;
  gradient?: readonly string[];
  track?: string;
}): ReactNode {
  const c = useColors(theme);
  const pct = Math.max(0, Math.min(100, value <= 1 ? value * 100 : value));
  return (
    <View
      style={{
        height,
        borderRadius: radii.pill,
        backgroundColor: track ?? c.inset,
        overflow: 'hidden',
      }}
    >
      {gradient ? (
        <GradientBox
          colors={gradient}
          variant="horizontal"
          style={{ width: `${pct}%`, height: '100%' }}
        >
          <View style={{ height }} />
        </GradientBox>
      ) : (
        <View
          style={{
            width: `${pct}%`,
            height: '100%',
            backgroundColor: fill ?? c.primary,
            borderRadius: radii.pill,
          }}
        />
      )}
    </View>
  );
}

// --- Toggle -----------------------------------------------------------------

export function Toggle({
  value,
  onValueChange,
  theme = 'light',
  disabled = false,
}: {
  value: boolean;
  onValueChange?: (next: boolean) => void;
  theme?: Theme;
  disabled?: boolean;
}): ReactNode {
  const c = useColors(theme);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      onPress={() => !disabled && onValueChange?.(!value)}
      style={{
        width: 46,
        height: 27,
        borderRadius: radii.pill,
        backgroundColor: value ? c.primary : c.inset,
        opacity: disabled ? 0.55 : 1,
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 3,
          left: value ? 22 : 3,
          width: 21,
          height: 21,
          borderRadius: radii.pill,
          backgroundColor: '#fff',
          shadowColor: '#000',
          shadowOpacity: 0.2,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 2 },
          elevation: 2,
        }}
      />
    </Pressable>
  );
}

// --- Avatar / icon tile -----------------------------------------------------

export function Avatar({
  label,
  color,
  size = 44,
  rounded = true,
  textStyle,
  style,
}: {
  label: string;
  color: string;
  size?: number;
  rounded?: boolean; // rounded-square vs circle
  textStyle?: StyleProp<TextStyle>;
  style?: StyleProp<ViewStyle>;
}): ReactNode {
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: rounded ? size * 0.28 : size / 2,
          backgroundColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <Text style={[{ color: '#fff', fontWeight: '800', fontSize: size * 0.4 }, textStyle]}>
        {label}
      </Text>
    </View>
  );
}

export function IconTile({
  name,
  bg,
  color,
  tile = 38,
  iconSize = 20,
  strokeWidth = 1.9,
}: {
  name: IconName;
  bg: string;
  color: string;
  tile?: number;
  iconSize?: number;
  strokeWidth?: number;
}): ReactNode {
  return (
    <View
      style={{
        width: tile,
        height: tile,
        borderRadius: radii.md,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={iconSize} color={color} strokeWidth={strokeWidth} />
    </View>
  );
}

// --- Header -----------------------------------------------------------------

/** Custom in-screen header: optional back tile, title + subtitle, optional right slot. */
export function ScreenHeader({
  title,
  subtitle,
  onBack,
  right,
  theme = 'light',
  large = false,
  closeIcon = false,
  style,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
  theme?: Theme;
  large?: boolean;
  closeIcon?: boolean;
  style?: StyleProp<ViewStyle>;
}): ReactNode {
  const c = useColors(theme);
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          paddingHorizontal: 20,
          paddingVertical: 12,
        },
        style,
      ]}
    >
      {onBack ? (
        <IconButton name={closeIcon ? 'x' : 'chevron-left'} onPress={onBack} theme={theme} />
      ) : null}
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: large ? 24 : 20,
            fontWeight: '700',
            letterSpacing: -0.3,
            color: c.text,
          }}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ fontSize: 12, color: c.muted, marginTop: 1 }} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

// --- Segmented underline tabs ----------------------------------------------

export function SegmentTabs({
  tabs,
  active,
  onChange,
  theme = 'light',
}: {
  tabs: string[];
  active: number;
  onChange?: (index: number) => void;
  theme?: Theme;
}): ReactNode {
  const c = useColors(theme);
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 24,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
      }}
    >
      {tabs.map((tab, i) => {
        const on = i === active;
        return (
          <Pressable
            key={tab}
            onPress={() => onChange?.(i)}
            style={{
              paddingBottom: 11,
              borderBottomWidth: 2.5,
              borderBottomColor: on ? c.primary : 'transparent',
              marginBottom: -1,
            }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: on ? '700' : '600',
                color: on ? c.primary : c.muted,
              }}
            >
              {tab}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// --- Section label ----------------------------------------------------------

export function SectionTitle({
  children,
  theme = 'light',
  style,
}: {
  children: ReactNode;
  theme?: Theme;
  style?: StyleProp<TextStyle>;
}): ReactNode {
  const c = useColors(theme);
  return (
    <Text style={[{ fontSize: 14, fontWeight: '800', color: c.text }, style]}>{children}</Text>
  );
}

// --- Form fields ------------------------------------------------------------

/** A labelled form field: bold caption above a child control. */
export function Field({
  label,
  children,
  theme = 'light',
  style,
}: {
  label: string;
  children: ReactNode;
  theme?: Theme;
  style?: StyleProp<ViewStyle>;
}): ReactNode {
  const c = useColors(theme);
  return (
    <View style={style}>
      <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text, marginBottom: 7 }}>
        {label}
      </Text>
      {children}
    </View>
  );
}

/** Bordered surface text input matching the design's field chrome, with an optional leading icon. */
export function TextField({
  icon,
  theme = 'light',
  style,
  right,
  ...props
}: TextInputProps & {
  icon?: IconName;
  theme?: Theme;
  style?: StyleProp<ViewStyle>;
  right?: ReactNode;
}): ReactNode {
  const c = useColors(theme);
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 11,
          backgroundColor: c.surface,
          borderColor: c.border,
          borderWidth: 1,
          borderRadius: radii.md,
          paddingHorizontal: 14,
          paddingVertical: 4,
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={18} color={c.faint} /> : null}
      <TextInput
        placeholderTextColor={c.faint}
        style={{ flex: 1, fontSize: 14.5, color: c.text, paddingVertical: 11 }}
        {...props}
      />
      {right}
    </View>
  );
}

/** Read-only search affordance (tappable) shown on browse surfaces. */
export function SearchBox({
  placeholder,
  onPress,
  theme = 'light',
}: {
  placeholder: string;
  onPress?: () => void;
  theme?: Theme;
}): ReactNode {
  const c = useColors(theme);
  return (
    <Pressable
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        backgroundColor: c.surface,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: radii.md,
        paddingHorizontal: 14,
        paddingVertical: 13,
      }}
    >
      <Icon name="search" size={19} color={c.faint} />
      <Text style={{ fontSize: 14.5, color: c.faint, flex: 1 }}>{placeholder}</Text>
    </Pressable>
  );
}
