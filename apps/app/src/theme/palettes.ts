import type { ThemePaletteId } from '@storyweave/core';

export type CardStyle = 'outlined' | 'filled';

export interface ThemePalette {
  readonly id: ThemePaletteId;
  readonly label: string;
  readonly lightPrimary: string;
  readonly lightContainer: string;
  readonly darkPrimary: string;
  readonly darkContainer: string;
  readonly lightBg: string;
  readonly darkBg: string;
  readonly cardRadius: number;
  readonly controlRadius: number;
  readonly fontScale: number;
  readonly borderWidthPx: number;
  readonly cardStyle: CardStyle;
}

/** 承接原 StoryWeave 6 套低饱和混色主题骨架：连圆角、线宽与字号比例联动 */
export const THEME_PALETTES: readonly ThemePalette[] = [
  {
    id: 'mono',
    label: '黑白',
    lightPrimary: '#1A1A1A',
    lightContainer: '#E8E8E4',
    darkPrimary: '#F2F2F2',
    darkContainer: '#262626',
    lightBg: '#F5F5F2',
    darkBg: '#0B0B0B',
    cardRadius: 24,
    controlRadius: 12,
    fontScale: 1,
    borderWidthPx: 1,
    cardStyle: 'outlined',
  },
  {
    id: 'teal',
    label: '青绿',
    lightPrimary: '#2F6B5E',
    lightContainer: '#D2E8E1',
    darkPrimary: '#8FD3C0',
    darkContainer: '#1E4B42',
    lightBg: '#F0F5F2',
    darkBg: '#07110E',
    cardRadius: 20,
    controlRadius: 10,
    fontScale: 0.98,
    borderWidthPx: 1.2,
    cardStyle: 'outlined',
  },
  {
    id: 'sky',
    label: '天蓝',
    lightPrimary: '#2E6FB8',
    lightContainer: '#D5E5F7',
    darkPrimary: '#8FBFEF',
    darkContainer: '#1D3E63',
    lightBg: '#F1F5FA',
    darkBg: '#060D16',
    cardRadius: 22,
    controlRadius: 12,
    fontScale: 1,
    borderWidthPx: 1,
    cardStyle: 'outlined',
  },
  {
    id: 'gold',
    label: '金黄',
    lightPrimary: '#9A7415',
    lightContainer: '#F3E6C4',
    darkPrimary: '#E8C86A',
    darkContainer: '#4A3A10',
    lightBg: '#F7F3E9',
    darkBg: '#120E06',
    cardRadius: 16,
    controlRadius: 8,
    fontScale: 1.03,
    borderWidthPx: 1.5,
    cardStyle: 'filled',
  },
  {
    id: 'magenta',
    label: '天紫',
    lightPrimary: '#A818A8',
    lightContainer: '#F6D5F6',
    darkPrimary: '#F57CF5',
    darkContainer: '#4A0A4A',
    lightBg: '#F9F0F8',
    darkBg: '#14060F',
    cardRadius: 12,
    controlRadius: 8,
    fontScale: 0.97,
    borderWidthPx: 1.6,
    cardStyle: 'outlined',
  },
  {
    id: 'midnight',
    label: '午夜紫',
    lightPrimary: '#482B6B',
    lightContainer: '#E2D8F0',
    darkPrimary: '#B79CE0',
    darkContainer: '#2E1A47',
    lightBg: '#F2EFF7',
    darkBg: '#0B0714',
    cardRadius: 26,
    controlRadius: 14,
    fontScale: 1,
    borderWidthPx: 1,
    cardStyle: 'outlined',
  },
];

export function getPaletteById(id: string | null | undefined): ThemePalette {
  const found = THEME_PALETTES.find((item) => item.id === id);
  return found ?? THEME_PALETTES[0]!;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const value = Number.parseInt(clean, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/** 按比例把主色低比例混入基准灰阶，使整个界面呈现统一氛围而不刺眼 */
export function blendHex(baseHex: string, tintHex: string, ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  const [br, bg, bb] = parseHex(baseHex);
  const [tr, tg, tb] = parseHex(tintHex);
  return toHex(br + (tr - br) * t, bg + (tg - bg) * t, bb + (tb - bb) * t);
}

export interface ResolvedThemeTokens {
  readonly bg: string;
  readonly surface: string;
  readonly surfaceLow: string;
  readonly surfaceHigh: string;
  readonly surfaceVariant: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly primaryContainer: string;
  readonly onPrimaryContainer: string;
  readonly text: string;
  readonly textMuted: string;
  readonly outline: string;
  readonly outlineVariant: string;
  readonly error: string;
  readonly cardRadius: number;
  readonly controlRadius: number;
  readonly borderWidthPx: number;
  readonly fontScale: number;
  readonly cardStyle: CardStyle;
}

export function resolveThemeTokens(paletteId: ThemePaletteId, dark: boolean): ResolvedThemeTokens {
  const palette = getPaletteById(paletteId);
  const primary = dark ? palette.darkPrimary : palette.lightPrimary;
  const primaryContainer = dark ? palette.darkContainer : palette.lightContainer;

  const baseSurface = dark ? '#121212' : '#FBFBF8';
  const baseLow = dark ? '#141414' : '#F4F4F1';
  const baseHigh = dark ? '#1E1E1E' : '#EBEBE7';
  const baseVariant = dark ? '#252525' : '#EDEDE9';
  const baseOutline = dark ? '#3A3A3A' : '#CDCDC8';
  const baseOutlineVariant = dark ? '#242424' : '#E3E3DE';
  const baseMuted = dark ? '#A8A8A8' : '#5C5C5A';

  return {
    bg: dark ? palette.darkBg : palette.lightBg,
    surface: blendHex(baseSurface, primary, dark ? 0.1 : 0.05),
    surfaceLow: blendHex(baseLow, primary, dark ? 0.11 : 0.06),
    surfaceHigh: blendHex(baseHigh, primary, dark ? 0.16 : 0.09),
    surfaceVariant: blendHex(baseVariant, primary, dark ? 0.22 : 0.12),
    primary,
    onPrimary: dark ? '#10100F' : '#FFFFFF',
    primaryContainer,
    onPrimaryContainer: dark ? '#EDEDEA' : '#1A1A1A',
    text: dark ? '#F2F2F2' : '#1A1A1A',
    textMuted: blendHex(baseMuted, primary, dark ? 0.22 : 0.16),
    outline: blendHex(baseOutline, primary, dark ? 0.5 : 0.42),
    outlineVariant: blendHex(baseOutlineVariant, primary, dark ? 0.4 : 0.32),
    error: dark ? '#F2B8B5' : '#AF3327',
    cardRadius: palette.cardRadius,
    controlRadius: palette.controlRadius,
    borderWidthPx: palette.borderWidthPx,
    fontScale: palette.fontScale,
    cardStyle: palette.cardStyle,
  };
}
