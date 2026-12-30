import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePlatform, SETTINGS_DIR, SETTINGS_PATH } from '@/features/app-context/test-support';
import { i18n, initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { DEFAULT_SETTINGS, loadSettings } from '@/storage/settings';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { useSettingsStore } from './use-settings-store';

beforeEach(() => {
  initI18n('en');
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
});

async function setup() {
  const storage = new ScriptedStorage(new MemoryStorage());

  await storage.mkdir(SETTINGS_DIR);
  const platform = makePlatform(storage);
  const hook = renderHook(() => useSettingsStore(platform, DEFAULT_SETTINGS));
  const reread = async () => (await loadSettings(storage, SETTINGS_PATH)).settings;
  const writes = () =>
    storage.log.filter((call) => call.op === 'writeText' && call.path === SETTINGS_PATH).length;

  return { ...hook, storage, reread, writes };
}

describe('useSettingsStore', () => {
  it('starts from the initial settings', async () => {
    const { result } = await setup();

    expect(result.current.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.current.getLatest()).toEqual(DEFAULT_SETTINGS);
  });

  it('applies a patch at once and writes it', async () => {
    const { result, reread } = await setup();
    let saved;

    await act(async () => {
      saved = await result.current.updateSettings({ theme: 'light' });
    });

    expect(saved).toEqual({ ok: true });
    expect(result.current.settings.theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect((await reread()).theme).toBe('light');
  });

  it('starts the writes one at a time, in the order of the calls', async () => {
    const { result, storage, reread, writes } = await setup();
    const first = storage.hold('writeText', SETTINGS_PATH);
    let results: Promise<unknown>[] = [];

    act(() => {
      results = [
        result.current.updateSettings({ theme: 'light' }),
        result.current.updateSettings({ autosave: false }),
        result.current.updateSettings({ theme: 'dark' }),
      ];
    });

    await first.reached;
    // The two newer writes wait for the first one: an older state must not land after a newer one.
    expect(writes()).toBe(1);
    first.release();

    await act(async () => {
      await Promise.all(results);
    });

    expect(writes()).toBe(3);
    const stored = await reread();

    expect(stored.theme).toBe('dark');
    expect(stored.autosave).toBe(false);
  });

  it('keeps the order when the first write fails, and reports that failure to its caller only', async () => {
    const { result, storage, reread } = await setup();
    const first = storage.hold('writeText', SETTINGS_PATH);
    let results: Promise<unknown>[] = [];

    act(() => {
      results = [
        result.current.updateSettings({ theme: 'light' }),
        result.current.updateSettings({ autosave: false }),
      ];
    });

    await first.reached;
    first.fail();
    let settled: unknown[] = [];

    await act(async () => {
      settled = await Promise.all(results);
    });

    expect(settled[0]).toMatchObject({ ok: false });
    expect(settled[1]).toEqual({ ok: true });
    // A failed write does not roll the applied values back; the next write carries them.
    expect(result.current.settings).toMatchObject({ theme: 'light', autosave: false });
    expect(await reread()).toMatchObject({ theme: 'light', autosave: false });
  });

  it('getLatest and getSaveTail answer for this moment, not for the last render', async () => {
    const { result, storage } = await setup();
    const getLatest = result.current.getLatest;
    const getSaveTail = result.current.getSaveTail;
    const before = getSaveTail();
    const gate = storage.hold('writeText', SETTINGS_PATH);
    // No render in between: the patch is already in `getLatest`, and the new write is the tail.
    let saved: Promise<unknown> = Promise.resolve();

    act(() => {
      saved = result.current.updateSettings({ autosave: false });
    });

    expect(getLatest().autosave).toBe(false);
    expect(getSaveTail()).toBe(saved);
    expect(getSaveTail()).not.toBe(before);
    await gate.reached;
    gate.release();

    await act(async () => {
      await saved;
    });
  });

  it('keeps the same getters across renders', async () => {
    const { result, rerender } = await setup();
    const { getLatest, getSaveTail } = result.current;

    rerender();
    expect(result.current.getLatest).toBe(getLatest);
    expect(result.current.getSaveTail).toBe(getSaveTail);
  });

  it('applies the language of a patch at once', async () => {
    const { result } = await setup();

    await act(async () => {
      await result.current.updateSettings({ language: 'ru' });
    });

    expect(i18n.language).toBe('ru');
    expect(i18n.t('common.save')).toBe('Сохранить');
  });

  it('takes the system language when the patch resets the language to null', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['uk-UA']);
    const { result } = await setup();

    await act(async () => {
      await result.current.updateSettings({ language: null });
    });

    expect(i18n.language).toBe('uk');
  });

  it('leaves the language alone when the patch has no language', async () => {
    const { result } = await setup();

    await act(async () => {
      await result.current.updateSettings({ theme: 'light' });
    });

    expect(i18n.language).toBe('en');
  });
});
