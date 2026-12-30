import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Language as UiLanguage } from '@/common/types/i18n/languages';
import type { SettingsLanguage as StoredLanguage } from '@/common/types/storage/settings';
import { LANGUAGES } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { loadSettings } from '@/storage/settings';

// The layers i18n and storage cannot import each other, so each keeps its own language list;
// src/app is the first place that sees both.
describe('the language lists of i18n and storage/settings', () => {
  it('are the same type', () => {
    expectTypeOf<UiLanguage>().toEqualTypeOf<StoredLanguage>();
  });

  it('storage accepts every language of i18n and rejects others', async () => {
    for (const language of LANGUAGES) {
      const storage = new MemoryStorage();

      await storage.writeText('/s.json', JSON.stringify({ formatVersion: 1, language }));
      const loaded = await loadSettings(storage, '/s.json');

      expect(loaded.settings.language, language).toBe(language);
      expect(loaded.warnings, language).toEqual([]);
    }

    const storage = new MemoryStorage();

    await storage.writeText('/s.json', JSON.stringify({ formatVersion: 1, language: 'de' }));
    const loaded = await loadSettings(storage, '/s.json');

    expect(loaded.settings.language).toBeNull();
    expect(loaded.warnings.map((warning) => warning.code)).toEqual(['invalid_value']);
  });
});
