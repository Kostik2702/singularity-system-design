import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  forgetOpenProject,
  OPEN_PROJECT_KEY,
  rememberOpenProject,
  takeOpenProject,
} from './page-restart';

function builtApp() {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  vi.stubEnv('DEV', false);
}

beforeEach(() => {
  window.sessionStorage.clear();
  builtApp();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function stored() {
  return window.sessionStorage.getItem(OPEN_PROJECT_KEY);
}

describe('the record of the open project', () => {
  it('holds the folder until it is taken, once', () => {
    rememberOpenProject('/p/a');
    expect(stored()).toBe('/p/a');
    expect(takeOpenProject()).toBe('/p/a');
    expect(stored()).toBeNull();
    expect(takeOpenProject()).toBeNull();
  });

  it('is gone once forgotten', () => {
    rememberOpenProject('/p/a');
    forgetOpenProject();
    expect(takeOpenProject()).toBeNull();
  });

  it.each([
    ['development', () => vi.stubEnv('DEV', true)],
    ['a browser', () => vi.unstubAllGlobals()],
  ])('is neither written nor read in %s', (_name, leave) => {
    leave();
    rememberOpenProject('/p/a');
    expect(stored()).toBeNull();
    window.sessionStorage.setItem(OPEN_PROJECT_KEY, '/p/b');
    expect(takeOpenProject()).toBeNull();
    forgetOpenProject();
    expect(stored()).toBe('/p/b');
  });

  it.each(['getItem', 'removeItem'] as const)('reports nothing when %s throws', (method) => {
    window.sessionStorage.setItem(OPEN_PROJECT_KEY, '/p/a');
    const errors = vi.spyOn(console, 'error');

    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new Error('refused');
    });

    // A record that cannot be erased would be reported again after every load.
    expect(takeOpenProject()).toBeNull();
    expect(() => forgetOpenProject()).not.toThrow();
    expect(errors).not.toHaveBeenCalled();
  });

  it('lets the app go on when the write is refused', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });

    expect(() => rememberOpenProject('/p/a')).not.toThrow();
    expect(takeOpenProject()).toBeNull();
  });
});
