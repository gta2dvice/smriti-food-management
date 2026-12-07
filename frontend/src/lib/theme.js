export const THEME_STORAGE_KEY = 'smriti_theme';
export const THEME_PREFERENCES = ['system', 'light', 'dark'];

export function normalizeThemePreference(value) {
  return THEME_PREFERENCES.includes(value) ? value : 'system';
}

export function resolveTheme(preference, prefersDark = false) {
  const normalized = normalizeThemePreference(preference);
  return normalized === 'system' ? (prefersDark ? 'dark' : 'light') : normalized;
}
