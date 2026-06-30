import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Svg, { Circle, Ellipse, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';

/**
 * Lumen mobile icon set (design import — "Lumen Mobile Screens").
 *
 * Vector line/solid icons ported 1:1 from the design's inline SVGs so the native app matches the
 * handoff exactly. Stroked icons inherit `color` + `strokeWidth`; a small set are solid (fill). Use via
 * the `<Icon name=… />` registry — names map to the design's iconography (Feather/Lucide lineage).
 */

export type IconName =
  | 'chevron-left'
  | 'chevron-right'
  | 'chevron-down'
  | 'chevron-up'
  | 'search'
  | 'bell'
  | 'code'
  | 'database'
  | 'users'
  | 'award'
  | 'mail'
  | 'lock'
  | 'eye'
  | 'shield-check'
  | 'check'
  | 'check-circle'
  | 'x'
  | 'x-circle'
  | 'clock'
  | 'plus'
  | 'more-vertical'
  | 'maximize'
  | 'download'
  | 'share'
  | 'trash'
  | 'star'
  | 'play'
  | 'bookmark'
  | 'sliders'
  | 'edit'
  | 'calendar'
  | 'calendar-plus'
  | 'video'
  | 'video-off'
  | 'grid'
  | 'cap'
  | 'clipboard-check'
  | 'file-text'
  | 'send'
  | 'message'
  | 'thumbs-up'
  | 'link'
  | 'mic'
  | 'mic-off'
  | 'screen-share'
  | 'hand'
  | 'phone'
  | 'bar-chart'
  | 'keypad'
  | 'camera'
  | 'loader'
  | 'circle';

type Pen = { color: string; sw: number };
type Draw = (p: Pen) => ReactNode;

const stroke = (color: string, sw: number) =>
  ({
    stroke: color,
    strokeWidth: sw,
    fill: 'none',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }) as const;

const REGISTRY: Record<IconName, Draw> = {
  'chevron-left': ({ color, sw }) => <Polyline points="15 18 9 12 15 6" {...stroke(color, sw)} />,
  'chevron-right': ({ color, sw }) => <Polyline points="9 6 15 12 9 18" {...stroke(color, sw)} />,
  'chevron-down': ({ color, sw }) => <Polyline points="6 9 12 15 18 9" {...stroke(color, sw)} />,
  'chevron-up': ({ color, sw }) => <Polyline points="18 15 12 9 6 15" {...stroke(color, sw)} />,
  search: ({ color, sw }) => (
    <>
      <Circle cx={11} cy={11} r={7} {...stroke(color, sw)} />
      <Path d="m21 21-4.3-4.3" {...stroke(color, sw)} />
    </>
  ),
  bell: ({ color, sw }) => (
    <>
      <Path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" {...stroke(color, sw)} />
      <Path d="M13.7 21a2 2 0 0 1-3.4 0" {...stroke(color, sw)} />
    </>
  ),
  code: ({ color, sw }) => (
    <>
      <Polyline points="16 18 22 12 16 6" {...stroke(color, sw)} />
      <Polyline points="8 6 2 12 8 18" {...stroke(color, sw)} />
    </>
  ),
  database: ({ color, sw }) => (
    <>
      <Ellipse cx={12} cy={5} rx={9} ry={3} {...stroke(color, sw)} />
      <Path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" {...stroke(color, sw)} />
      <Path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" {...stroke(color, sw)} />
    </>
  ),
  users: ({ color, sw }) => (
    <>
      <Path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" {...stroke(color, sw)} />
      <Circle cx={9} cy={7} r={4} {...stroke(color, sw)} />
      <Path d="M23 21v-2a4 4 0 0 0-3-3.87" {...stroke(color, sw)} />
      <Path d="M16 3.13a4 4 0 0 1 0 7.75" {...stroke(color, sw)} />
    </>
  ),
  award: ({ color, sw }) => (
    <>
      <Circle cx={12} cy={8} r={6} {...stroke(color, sw)} />
      <Path d="M15.5 13.5 17 22l-5-3-5 3 1.5-8.5" {...stroke(color, sw)} />
    </>
  ),
  mail: ({ color, sw }) => (
    <>
      <Rect x={2} y={4} width={20} height={16} rx={2} {...stroke(color, sw)} />
      <Path d="m22 7-10 6L2 7" {...stroke(color, sw)} />
    </>
  ),
  lock: ({ color, sw }) => (
    <>
      <Rect x={3} y={11} width={18} height={11} rx={2} {...stroke(color, sw)} />
      <Path d="M7 11V7a5 5 0 0 1 10 0v4" {...stroke(color, sw)} />
    </>
  ),
  eye: ({ color, sw }) => (
    <>
      <Path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" {...stroke(color, sw)} />
      <Circle cx={12} cy={12} r={3} {...stroke(color, sw)} />
    </>
  ),
  'shield-check': ({ color, sw }) => (
    <>
      <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" {...stroke(color, sw)} />
      <Path d="m9 12 2 2 4-4" {...stroke(color, sw)} />
    </>
  ),
  check: ({ color, sw }) => <Polyline points="20 6 9 17 4 12" {...stroke(color, sw)} />,
  'check-circle': ({ color, sw }) => (
    <>
      <Circle cx={12} cy={12} r={9} {...stroke(color, sw)} />
      <Polyline points="8.5 12.5 11 15 15.5 9.5" {...stroke(color, sw)} />
    </>
  ),
  x: ({ color, sw }) => (
    <>
      <Line x1={18} y1={6} x2={6} y2={18} {...stroke(color, sw)} />
      <Line x1={6} y1={6} x2={18} y2={18} {...stroke(color, sw)} />
    </>
  ),
  'x-circle': ({ color, sw }) => (
    <>
      <Circle cx={12} cy={12} r={9.5} {...stroke(color, sw)} />
      <Line x1={9} y1={9} x2={15} y2={15} {...stroke(color, sw)} />
      <Line x1={15} y1={9} x2={9} y2={15} {...stroke(color, sw)} />
    </>
  ),
  clock: ({ color, sw }) => (
    <>
      <Circle cx={12} cy={12} r={9} {...stroke(color, sw)} />
      <Polyline points="12 7 12 12 16 14" {...stroke(color, sw)} />
    </>
  ),
  plus: ({ color, sw }) => (
    <>
      <Line x1={12} y1={5} x2={12} y2={19} {...stroke(color, sw)} />
      <Line x1={5} y1={12} x2={19} y2={12} {...stroke(color, sw)} />
    </>
  ),
  'more-vertical': ({ color }) => (
    <>
      <Circle cx={12} cy={5} r={1.6} fill={color} />
      <Circle cx={12} cy={12} r={1.6} fill={color} />
      <Circle cx={12} cy={19} r={1.6} fill={color} />
    </>
  ),
  maximize: ({ color, sw }) => (
    <Path
      d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3"
      {...stroke(color, sw)}
    />
  ),
  download: ({ color, sw }) => (
    <>
      <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" {...stroke(color, sw)} />
      <Polyline points="7 10 12 15 17 10" {...stroke(color, sw)} />
      <Line x1={12} y1={15} x2={12} y2={3} {...stroke(color, sw)} />
    </>
  ),
  share: ({ color, sw }) => (
    <>
      <Circle cx={18} cy={5} r={3} {...stroke(color, sw)} />
      <Circle cx={6} cy={12} r={3} {...stroke(color, sw)} />
      <Circle cx={18} cy={19} r={3} {...stroke(color, sw)} />
      <Line x1={8.6} y1={13.5} x2={15.4} y2={17.5} {...stroke(color, sw)} />
      <Line x1={15.4} y1={6.5} x2={8.6} y2={10.5} {...stroke(color, sw)} />
    </>
  ),
  trash: ({ color, sw }) => (
    <>
      <Path
        d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"
        {...stroke(color, sw)}
      />
      <Line x1={10} y1={11} x2={10} y2={17} {...stroke(color, sw)} />
      <Line x1={14} y1={11} x2={14} y2={17} {...stroke(color, sw)} />
    </>
  ),
  star: ({ color }) => (
    <Path
      d="M12 2l2.9 6.3 6.9.7-5.1 4.7 1.4 6.8L12 17.8 5.9 20.5l1.4-6.8L2.2 9l6.9-.7z"
      fill={color}
    />
  ),
  play: ({ color }) => <Path d="M8 5v14l11-7z" fill={color} />,
  bookmark: ({ color, sw }) => (
    <Path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" {...stroke(color, sw)} />
  ),
  sliders: ({ color, sw }) => (
    <>
      <Line x1={4} y1={6} x2={20} y2={6} {...stroke(color, sw)} />
      <Line x1={7} y1={12} x2={17} y2={12} {...stroke(color, sw)} />
      <Line x1={10} y1={18} x2={14} y2={18} {...stroke(color, sw)} />
    </>
  ),
  edit: ({ color, sw }) => (
    <>
      <Path d="M12 20h9" {...stroke(color, sw)} />
      <Path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" {...stroke(color, sw)} />
    </>
  ),
  calendar: ({ color, sw }) => (
    <>
      <Rect x={3} y={4} width={18} height={18} rx={2} {...stroke(color, sw)} />
      <Line x1={16} y1={2} x2={16} y2={6} {...stroke(color, sw)} />
      <Line x1={8} y1={2} x2={8} y2={6} {...stroke(color, sw)} />
      <Line x1={3} y1={10} x2={21} y2={10} {...stroke(color, sw)} />
    </>
  ),
  'calendar-plus': ({ color, sw }) => (
    <>
      <Rect x={3} y={4} width={18} height={18} rx={2} {...stroke(color, sw)} />
      <Line x1={16} y1={2} x2={16} y2={6} {...stroke(color, sw)} />
      <Line x1={8} y1={2} x2={8} y2={6} {...stroke(color, sw)} />
      <Line x1={3} y1={10} x2={21} y2={10} {...stroke(color, sw)} />
      <Line x1={12} y1={14} x2={12} y2={18} {...stroke(color, sw)} />
      <Line x1={10} y1={16} x2={14} y2={16} {...stroke(color, sw)} />
    </>
  ),
  video: ({ color, sw }) => (
    <>
      <Path d="M23 7l-7 5 7 5z" {...stroke(color, sw)} />
      <Rect x={1} y={5} width={15} height={14} rx={2} {...stroke(color, sw)} />
    </>
  ),
  'video-off': ({ color, sw }) => (
    <>
      <Path d="M16 16v2a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2" {...stroke(color, sw)} />
      <Line x1={1} y1={1} x2={23} y2={23} {...stroke(color, sw)} />
      <Path d="M10 6h4a2 2 0 0 1 2 2v4l1.5 1.5" {...stroke(color, sw)} />
    </>
  ),
  grid: ({ color, sw }) => (
    <>
      <Rect x={3} y={3} width={7} height={7} rx={1.7} {...stroke(color, sw)} />
      <Rect x={14} y={3} width={7} height={7} rx={1.7} {...stroke(color, sw)} />
      <Rect x={3} y={14} width={7} height={7} rx={1.7} {...stroke(color, sw)} />
      <Rect x={14} y={14} width={7} height={7} rx={1.7} {...stroke(color, sw)} />
    </>
  ),
  cap: ({ color, sw }) => (
    <>
      <Path d="M22 10 12 5 2 10l10 5 10-5z" {...stroke(color, sw)} />
      <Path d="M6 12v5c0 1 2.7 3 6 3s6-2 6-3v-5" {...stroke(color, sw)} />
    </>
  ),
  'clipboard-check': ({ color, sw }) => (
    <>
      <Path d="M9 11l3 3L22 4" {...stroke(color, sw)} />
      <Path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" {...stroke(color, sw)} />
    </>
  ),
  'file-text': ({ color, sw }) => (
    <>
      <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" {...stroke(color, sw)} />
      <Polyline points="14 2 14 8 20 8" {...stroke(color, sw)} />
      <Line x1={9} y1={15} x2={15} y2={15} {...stroke(color, sw)} />
    </>
  ),
  send: ({ color, sw }) => (
    <>
      <Line x1={22} y1={2} x2={11} y2={13} {...stroke(color, sw)} />
      <Polygon points="22 2 15 22 11 13 2 9 22 2" {...stroke(color, sw)} />
    </>
  ),
  message: ({ color, sw }) => (
    <Path
      d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
      {...stroke(color, sw)}
    />
  ),
  'thumbs-up': ({ color, sw }) => (
    <>
      <Path d="M7 10v12" {...stroke(color, sw)} />
      <Path
        d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88z"
        {...stroke(color, sw)}
      />
    </>
  ),
  link: ({ color, sw }) => (
    <>
      <Path
        d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"
        {...stroke(color, sw)}
      />
      <Path
        d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
        {...stroke(color, sw)}
      />
    </>
  ),
  mic: ({ color, sw }) => (
    <>
      <Path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" {...stroke(color, sw)} />
      <Path d="M19 10v1a7 7 0 0 1-14 0v-1" {...stroke(color, sw)} />
      <Line x1={12} y1={19} x2={12} y2={22} {...stroke(color, sw)} />
    </>
  ),
  'mic-off': ({ color, sw }) => (
    <>
      <Line x1={1} y1={1} x2={23} y2={23} {...stroke(color, sw)} />
      <Path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.7" {...stroke(color, sw)} />
      <Path d="M19 10v1a7 7 0 0 1-.6 2.7M12 19v3" {...stroke(color, sw)} />
    </>
  ),
  'screen-share': ({ color, sw }) => (
    <>
      <Rect x={2} y={3} width={20} height={14} rx={2} {...stroke(color, sw)} />
      <Path d="M8 21h8M12 17v4M12 7v4M9.5 9.5 12 7l2.5 2.5" {...stroke(color, sw)} />
    </>
  ),
  hand: ({ color, sw }) => (
    <>
      <Path d="M18 11V6a2 2 0 0 0-4 0v5" {...stroke(color, sw)} />
      <Path d="M14 10V4a2 2 0 0 0-4 0v6" {...stroke(color, sw)} />
      <Path d="M10 10.5V6a2 2 0 0 0-4 0v8" {...stroke(color, sw)} />
      <Path
        d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"
        {...stroke(color, sw)}
      />
    </>
  ),
  phone: ({ color }) => (
    <Path
      d="M21 15.46l-5.27-.61-2.52 2.52a15.05 15.05 0 0 1-6.59-6.59l2.53-2.53L8.54 3H3.03C2.45 13.18 10.82 21.55 21 20.97z"
      fill={color}
    />
  ),
  'bar-chart': ({ color, sw }) => (
    <>
      <Line x1={4} y1={21} x2={4} y2={14} {...stroke(color, sw)} />
      <Line x1={4} y1={10} x2={4} y2={3} {...stroke(color, sw)} />
      <Line x1={12} y1={21} x2={12} y2={12} {...stroke(color, sw)} />
      <Line x1={12} y1={8} x2={12} y2={3} {...stroke(color, sw)} />
      <Line x1={20} y1={21} x2={20} y2={16} {...stroke(color, sw)} />
      <Line x1={20} y1={12} x2={20} y2={3} {...stroke(color, sw)} />
      <Line x1={1} y1={14} x2={7} y2={14} {...stroke(color, sw)} />
      <Line x1={9} y1={8} x2={15} y2={8} {...stroke(color, sw)} />
      <Line x1={17} y1={16} x2={23} y2={16} {...stroke(color, sw)} />
    </>
  ),
  keypad: ({ color, sw }) => (
    <>
      <Rect x={2} y={4} width={20} height={16} rx={2} {...stroke(color, sw)} />
      <Path
        d="M8 9h.01M12 9h.01M16 9h.01M8 13h.01M12 13h.01M16 13h.01"
        {...stroke(color, sw + 0.4)}
      />
    </>
  ),
  camera: ({ color, sw }) => (
    <>
      <Path
        d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"
        {...stroke(color, sw)}
      />
      <Circle cx={12} cy={13} r={3} {...stroke(color, sw)} />
    </>
  ),
  loader: ({ color, sw }) => <Path d="M21 12a9 9 0 1 1-6.2-8.6" {...stroke(color, sw)} />,
  circle: ({ color, sw }) => <Circle cx={12} cy={12} r={9} {...stroke(color, sw)} />,
};

export type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
};

/** Render a design icon. Stroked icons take `color` + `strokeWidth`; solid icons take `color` as fill. */
export function Icon({
  name,
  size = 22,
  color = '#161a27',
  strokeWidth = 1.9,
  style,
}: IconProps): ReactNode {
  const draw = REGISTRY[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={style}>
      {draw({ color, sw: strokeWidth })}
    </Svg>
  );
}
