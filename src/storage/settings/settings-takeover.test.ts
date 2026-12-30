import { describe, expect, it } from 'vitest';
import type { Settings } from '@/common/types/storage/settings';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { loadSettings, saveSettings } from './index';

const PATH = '/cfg/settings.json';

/** Settings loaded while the file could not be read; it holds a theme this build does not know. */
async function loadedBlind() {
  const storage = new ScriptedStorage(new MemoryStorage());

  await storage.mkdir('/cfg');
  await storage.writeText(PATH, '{"formatVersion":1,"theme":"neon"}');
  storage.failOn('readText', { match: PATH });
  const { settings } = await loadSettings(storage, PATH);

  return { storage, settings };
}

async function savedTheme(storage: ScriptedStorage): Promise<unknown> {
  const saved = JSON.parse(await storage.readText(PATH)) as Settings;

  return saved.theme;
}

describe('saveSettings after a failed read', () => {
  it('a theme changed and changed back stays, the unusable value of the file does not return', async () => {
    const { storage, settings } = await loadedBlind();

    storage.failOn('writeText', { match: PATH });
    await expect(saveSettings(storage, PATH, { ...settings, theme: 'light' })).rejects.toThrow();
    await saveSettings(storage, PATH, { ...settings, theme: 'dark' });

    await expect(savedTheme(storage)).resolves.toBe('dark');
  });

  it('a theme the user never touched keeps the unusable value of the file', async () => {
    const { storage, settings } = await loadedBlind();

    await saveSettings(storage, PATH, settings);

    await expect(savedTheme(storage)).resolves.toBe('neon');
  });
});
