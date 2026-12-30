import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme } from './theme';

type Listener = () => void;

/** `matchMedia` with a controlled value: `setLight()` changes the OS setting and dispatches `change`. */
function mockSystem(isInitiallyLight: boolean) {
  let isLight = isInitiallyLight;
  const listeners = new Set<Listener>();

  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('light') ? isLight : !isLight;
    },
    media: query,
    addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
  }));

  return {
    setLight(isNowLight: boolean) {
      isLight = isNowLight;
      listeners.forEach((listener) => listener());
    },
    listenerCount: () => listeners.size,
  };
}

function theme() {
  return document.documentElement.getAttribute('data-theme');
}

describe('applyTheme', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    applyTheme('dark');
    vi.unstubAllGlobals();
  });

  it('sets the explicit theme on <html> and switches without reload', () => {
    applyTheme('light');
    expect(theme()).toBe('light');
    applyTheme('dark');
    expect(theme()).toBe('dark');
  });

  it('system follows the OS setting at the moment of the call', () => {
    mockSystem(true);
    applyTheme('system');
    expect(theme()).toBe('light');
  });

  it('system reacts to an OS setting change, both directions', () => {
    const os = mockSystem(false);

    applyTheme('system');
    expect(theme()).toBe('dark');
    os.setLight(true);
    expect(theme()).toBe('light');
    os.setLight(false);
    expect(theme()).toBe('dark');
  });

  it('an explicit mode stops following the OS', () => {
    const os = mockSystem(false);

    applyTheme('system');
    applyTheme('light');
    expect(os.listenerCount()).toBe(0);
    os.setLight(false);
    expect(theme()).toBe('light');
  });

  it('repeated system calls do not pile up listeners', () => {
    const os = mockSystem(false);

    applyTheme('system');
    applyTheme('system');
    expect(os.listenerCount()).toBe(1);
  });

  it('system falls back to dark when matchMedia is unavailable', () => {
    vi.stubGlobal('matchMedia', undefined);
    applyTheme('system');
    expect(theme()).toBe('dark');
  });
});
