export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_ATTRIBUTE = 'data-theme';

const LIGHT_QUERY = '(prefers-color-scheme: light)';

let stopWatchingSystem: (() => void) | null = null;

function systemPrefersLight(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(LIGHT_QUERY).matches;
}

function setAttribute(theme: ResolvedTheme): void {
  document.documentElement.setAttribute(THEME_ATTRIBUTE, theme);
}

/**
 * Ставит тему атрибутом data-theme на <html>. 'system' следует настройке ОС
 * и обновляется при её смене, пока не вызван applyTheme с другим режимом.
 */
export function applyTheme(mode: ThemeMode): void {
  stopWatchingSystem?.();
  stopWatchingSystem = null;

  if (mode !== 'system') {
    setAttribute(mode);

    return;
  }

  const apply = () => setAttribute(systemPrefersLight() ? 'light' : 'dark');

  apply();

  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia(LIGHT_QUERY);

    query.addEventListener('change', apply);
    stopWatchingSystem = () => query.removeEventListener('change', apply);
  }
}
