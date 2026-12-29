import type { ResolvedTheme, ThemeMode } from '../../common/types/ui/theme';
import { THEME_MODE } from '../../common/constants/shared/theme-mode';
import { DOM_EVENT } from '../../common/constants/shared/dom-event';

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

  if (mode !== THEME_MODE.system) {
    setAttribute(mode);

    return;
  }

  const apply = () => setAttribute(systemPrefersLight() ? THEME_MODE.light : THEME_MODE.dark);

  apply();

  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia(LIGHT_QUERY);

    query.addEventListener(DOM_EVENT.change, apply);
    stopWatchingSystem = () => query.removeEventListener(DOM_EVENT.change, apply);
  }
}
