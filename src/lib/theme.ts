import { browser } from 'wxt/browser';

export type ThemePreference = 'light' | 'dark' | 'auto';

/** Storage key for the overlay theme preference (see M4 §10). */
export const THEME_STORAGE_KEY = 'readit.theme';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'auto'];

function isTheme(value: unknown): value is ThemePreference {
  return typeof value === 'string' && THEMES.includes(value as ThemePreference);
}

export async function readTheme(): Promise<ThemePreference> {
  try {
    const stored = await browser.storage.local.get(THEME_STORAGE_KEY);
    const value = stored[THEME_STORAGE_KEY];
    return isTheme(value) ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export async function saveTheme(theme: ThemePreference): Promise<void> {
  await browser.storage.local.set({ [THEME_STORAGE_KEY]: theme });
}

/** Resolve `auto` against the page's current color-scheme preference. */
export function resolveTheme(theme: ThemePreference): 'light' | 'dark' {
  if (theme !== 'auto') {
    return theme;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}
