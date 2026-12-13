import { useEffect } from 'react';
import { useMediaQuery } from './useMediaQuery';

export type SystemTheme = 'light' | 'dark';

/** Matches when the device is set to dark mode. */
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * The device's light or dark setting, kept up to date when it changes.
 * Light where matchMedia is unavailable (server render, old browsers).
 */
export function useSystemTheme(): SystemTheme {
  return useMediaQuery(SYSTEM_DARK_QUERY) ? 'dark' : 'light';
}

/**
 * Sets `data-theme` on <html> while the calling page is open, and puts back
 * whatever was there before when it closes, so other pages are unaffected.
 */
export function useDocumentTheme(theme: SystemTheme): void {
  // Declared first so it records the value before the effect below changes it.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    return () => {
      if (previous === undefined) delete root.dataset.theme;
      else root.dataset.theme = previous;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
}
