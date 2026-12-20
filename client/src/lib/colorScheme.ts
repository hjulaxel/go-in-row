/**
 * Light or dark mode, chosen with the top-bar toggle and remembered per
 * device in localStorage. Dark is the default. public/theme-init.js applies
 * the stored choice before the first paint; this module changes it later.
 */
import { useSyncExternalStore } from 'react';

export type ColorScheme = 'light' | 'dark';

const STORAGE_KEY = 'gir:color-scheme';
/** Browser chrome colour (mobile address bar) per scheme: the page background. */
const THEME_COLOR: Record<ColorScheme, string> = { dark: '#0b1416', light: '#edf4f5' };

const listeners = new Set<() => void>();

export function getColorScheme(): ColorScheme {
  return document.documentElement.dataset.scheme === 'light' ? 'light' : 'dark';
}

function apply(scheme: ColorScheme): void {
  document.documentElement.dataset.scheme = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[scheme]);
  listeners.forEach((l) => l());
}

export function setColorScheme(scheme: ColorScheme): void {
  try {
    localStorage.setItem(STORAGE_KEY, scheme);
  } catch {
    /* private mode / quota: the choice lasts until the tab closes */
  }
  apply(scheme);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changed it: follow along.
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) apply(e.newValue === 'light' ? 'light' : 'dark');
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(subscribe, getColorScheme, () => 'dark');
}
