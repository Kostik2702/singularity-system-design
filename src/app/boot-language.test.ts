// A refused translation file must not reach `boot`: the user would see a failed start instead of the interface.
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('@/i18n/locales/ru.json');
});

describe('boot: the translation file did not load', () => {
  it('finishes in English, the setting is kept', async () => {
    vi.resetModules();

    vi.doMock('@/i18n/locales/ru.json', () => {
      throw new Error('404');
    });

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { boot } = await import('./boot');
    const { i18n } = await import('@/i18n');
    const { MemoryStorage } = await import('@/storage/adapters/memory/memory-storage');
    const { DEFAULT_SETTINGS, saveSettings } = await import('@/storage/settings');
    const { makePlatform, SETTINGS_DIR, SETTINGS_PATH } =
      await import('@/features/app-context/test-support');
    const storage = new MemoryStorage();

    await storage.mkdir(SETTINGS_DIR);
    await saveSettings(storage, SETTINGS_PATH, { ...DEFAULT_SETTINGS, language: 'ru' });

    const result = await boot(async () => makePlatform(storage));

    expect(result.settings.language).toBe('ru');
    expect(i18n.t('common.save')).toBe('Save');
    expect(document.documentElement.lang).toBe('en');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"ru"'), expect.anything());
  });
});
