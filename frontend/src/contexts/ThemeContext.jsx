import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { normalizeThemePreference, resolveTheme, THEME_STORAGE_KEY } from '../lib/theme.js';

const ThemeContext = createContext(null);

function readThemePreference() {
  try {
    return normalizeThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

function readSystemPreference() {
  return typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

export function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(readThemePreference);
  const [prefersDark, setPrefersDark] = useState(readSystemPreference);
  const resolvedTheme = resolveTheme(preference, prefersDark);

  const updatePreference = useCallback((value) => {
    const next = normalizeThemePreference(value);
    setPreference(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Appearance remains available for this session if storage is unavailable.
    }
  }, []);

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const updateSystemTheme = (event) => setPrefersDark(event.matches);
    setPrefersDark(media.matches);
    media.addEventListener?.('change', updateSystemTheme);
    return () => media.removeEventListener?.('change', updateSystemTheme);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.dataset.themePreference = preference;
    document.documentElement.style.colorScheme = resolvedTheme;
  }, [preference, resolvedTheme]);

  const value = useMemo(() => ({
    preference,
    resolvedTheme,
    setThemePreference: updatePreference
  }), [preference, resolvedTheme, updatePreference]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside ThemeProvider.');
  return value;
}
