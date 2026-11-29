import { ObjectBackgroundColor } from '../types/model';

export interface ObjectColorPreset {
  key: ObjectBackgroundColor;
  label: string;
  fill: string;
  secondaryFill: string;
  headerFill: string;
  swatch: string;
  ring: string;
}

export const OBJECT_COLOR_PRESETS: ObjectColorPreset[] = [
  {
    key: 'blue',
    label: 'Blue',
    fill: '#dbeafe',
    secondaryFill: '#eff6ff',
    headerFill: '#bfdbfe',
    swatch: '#3b82f6',
    ring: '#1d4ed8',
  },
  {
    key: 'orange',
    label: 'Orange',
    fill: '#ffedd5',
    secondaryFill: '#fff7ed',
    headerFill: '#fed7aa',
    swatch: '#f97316',
    ring: '#c2410c',
  },
  {
    key: 'green',
    label: 'Green',
    fill: '#dcfce7',
    secondaryFill: '#f0fdf4',
    headerFill: '#bbf7d0',
    swatch: '#22c55e',
    ring: '#15803d',
  },
  {
    key: 'red',
    label: 'Red',
    fill: '#fee2e2',
    secondaryFill: '#fef2f2',
    headerFill: '#fecaca',
    swatch: '#ef4444',
    ring: '#b91c1c',
  },
  {
    key: 'purple',
    label: 'Purple',
    fill: '#f3e8ff',
    secondaryFill: '#faf5ff',
    headerFill: '#e9d5ff',
    swatch: '#a855f7',
    ring: '#7e22ce',
  },
  {
    key: 'white',
    label: 'White',
    fill: '#ffffff',
    secondaryFill: '#f8fafc',
    headerFill: '#f1f5f9',
    swatch: '#ffffff',
    ring: '#64748b',
  },
];

const COLOR_MAP = new Map<ObjectBackgroundColor, ObjectColorPreset>(
  OBJECT_COLOR_PRESETS.map((p) => [p.key, p])
);

export function getObjectColorPreset(
  color?: ObjectBackgroundColor,
  defaultWhiteFill = '#ffffff',
  defaultWhiteSecondary = '#f8fafc',
  defaultWhiteHeader = '#f1f5f9'
): {
  fill: string;
  secondaryFill: string;
  headerFill: string;
} {
  if (!color || color === 'white') {
    return {
      fill: defaultWhiteFill,
      secondaryFill: defaultWhiteSecondary,
      headerFill: defaultWhiteHeader,
    };
  }
  const preset = COLOR_MAP.get(color);
  if (!preset) {
    return {
      fill: defaultWhiteFill,
      secondaryFill: defaultWhiteSecondary,
      headerFill: defaultWhiteHeader,
    };
  }
  return {
    fill: preset.fill,
    secondaryFill: preset.secondaryFill,
    headerFill: preset.headerFill,
  };
}
