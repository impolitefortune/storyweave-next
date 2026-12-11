import { ThemePaletteIdSchema, type ThemePaletteId } from '@storyweave/core';
import { create } from 'zustand';
import { resolveThemeTokens } from '../theme/palettes';

const STORAGE_KEY_DARK = 'sw_theme_dark';
const STORAGE_KEY_PALETTE = 'sw_theme_palette';

function readInitialDark(): boolean {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_DARK);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // 隐私模式或非浏览器环境下安全回退
  }
  return true;
}

function readInitialPalette(): ThemePaletteId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_PALETTE);
    const parsed = ThemePaletteIdSchema.safeParse(saved);
    if (parsed.success) return parsed.data;
  } catch {
    // 安全回退
  }
  return 'mono';
}

export function applyThemeToDocument(paletteId: ThemePaletteId, dark: boolean): void {
  if (typeof document === 'undefined') return;
  const tokens = resolveThemeTokens(paletteId, dark);
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.palette = paletteId;

  const vars: Record<string, string> = {
    '--sw-bg': tokens.bg,
    '--sw-surface': tokens.surface,
    '--sw-surface-low': tokens.surfaceLow,
    '--sw-surface-high': tokens.surfaceHigh,
    '--sw-surface-variant': tokens.surfaceVariant,
    '--sw-primary': tokens.primary,
    '--sw-on-primary': tokens.onPrimary,
    '--sw-primary-container': tokens.primaryContainer,
    '--sw-on-primary-container': tokens.onPrimaryContainer,
    '--sw-text': tokens.text,
    '--sw-text-muted': tokens.textMuted,
    '--sw-outline': tokens.outline,
    '--sw-outline-variant': tokens.outlineVariant,
    '--sw-error': tokens.error,
    '--sw-card-radius': `${tokens.cardRadius}px`,
    '--sw-control-radius': `${tokens.controlRadius}px`,
    '--sw-border-width': `${tokens.borderWidthPx}px`,
    '--sw-font-scale': String(tokens.fontScale),
  };

  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', tokens.bg);
  }
}

interface ThemeState {
  dark: boolean;
  paletteId: ThemePaletteId;
  toggleDark: () => void;
  setPalette: (paletteId: ThemePaletteId) => void;
  syncDocument: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  dark: readInitialDark(),
  paletteId: readInitialPalette(),
  toggleDark: () => {
    const nextDark = !get().dark;
    try {
      localStorage.setItem(STORAGE_KEY_DARK, String(nextDark));
    } catch {
      // 忽略存储配额错误
    }
    applyThemeToDocument(get().paletteId, nextDark);
    set({ dark: nextDark });
  },
  setPalette: (paletteId) => {
    try {
      localStorage.setItem(STORAGE_KEY_PALETTE, paletteId);
    } catch {
      // 忽略存储配额错误
    }
    applyThemeToDocument(paletteId, get().dark);
    set({ paletteId });
  },
  syncDocument: () => {
    const { paletteId, dark } = get();
    applyThemeToDocument(paletteId, dark);
  },
}));
