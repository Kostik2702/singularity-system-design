import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Settings } from '@/common/types/storage/settings';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './index';

const PATH = '/cfg/settings.json';

async function storageWith(text?: string): Promise<MemoryStorage> {
  const storage = new MemoryStorage();

  await storage.mkdir('/cfg');

  if (text !== undefined) {
    await storage.writeText(PATH, text);
  }

  return storage;
}

describe('loadSettings', () => {
  it('returns defaults without warnings when the file is missing', async () => {
    const storage = await storageWith();
    const result = await loadSettings(storage, PATH);

    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.warnings).toEqual([]);
    expect(await storage.exists(PATH)).toBe(false);
  });

  it('returns defaults when the parent directory is missing too', async () => {
    const result = await loadSettings(new MemoryStorage(), PATH);

    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.warnings).toEqual([]);
  });

  it('reports unreadable for a read error other than not_found', async () => {
    const storage = await storageWith();

    await storage.mkdir(PATH); // reading a directory is an io error
    const result = await loadSettings(storage, PATH);

    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.warnings.map((warning) => warning.code)).toEqual(['unreadable']);
  });

  it.each([
    ['broken JSON', '{ "theme": ', 'invalid_json'],
    ['empty file', '', 'invalid_json'],
    ['array', '[1, 2]', 'invalid_shape'],
    ['null', 'null', 'invalid_shape'],
    ['number', '42', 'invalid_shape'],
    ['string', '"dark"', 'invalid_shape'],
  ])('%s: defaults, one warning, file text untouched', async (_name, text, code) => {
    const storage = await storageWith(text);
    const result = await loadSettings(storage, PATH);

    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.code).toBe(code);
    expect(await storage.readText(PATH)).toBe(text);
  });

  it('newer formatVersion: all defaults, newer_version, file untouched', async () => {
    const text = JSON.stringify({ formatVersion: 2, theme: 'light', extra: 1 });
    const storage = await storageWith(text);
    const result = await loadSettings(storage, PATH);

    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.warnings.map((warning) => warning.code)).toEqual(['newer_version']);
    expect(await storage.readText(PATH)).toBe(text);
  });

  it('partial file: missing keys default, no warnings', async () => {
    const storage = await storageWith('{ "theme": "light" }');
    const result = await loadSettings(storage, PATH);

    expect(result.settings).toEqual({ ...DEFAULT_SETTINGS, theme: 'light' });
    expect(result.warnings).toEqual([]);
  });

  it('empty object gives defaults without warnings', async () => {
    const result = await loadSettings(await storageWith('{}'), PATH);

    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.warnings).toEqual([]);
  });

  it('one invalid value: that key defaults with a warning, others are kept', async () => {
    const text = JSON.stringify({
      formatVersion: 1,
      language: 'ru',
      theme: 'pink',
      autosave: false,
      projectsRoot: '/work',
    });
    const storage = await storageWith(text);
    const result = await loadSettings(storage, PATH);

    expect(result.settings).toEqual({
      formatVersion: 1,
      language: 'ru',
      theme: 'dark',
      autosave: false,
      projectsRoot: '/work',
    });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({ code: 'invalid_value', path: 'theme' });
    expect(await storage.readText(PATH)).toBe(text);
  });

  it('several invalid values give one warning each', async () => {
    const text = JSON.stringify({ language: 'de', autosave: 'yes', projectsRoot: 5 });
    const result = await loadSettings(await storageWith(text), PATH);

    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.warnings.map((warning) => warning.path)).toEqual([
      'language',
      'autosave',
      'projectsRoot',
    ]);
  });

  it('accepts explicit null for language and projectsRoot', async () => {
    const text = JSON.stringify({ language: null, projectsRoot: null, autosave: false });
    const result = await loadSettings(await storageWith(text), PATH);

    expect(result.settings).toEqual({ ...DEFAULT_SETTINGS, autosave: false });
    expect(result.warnings).toEqual([]);
  });

  it('invalid formatVersion value (not a newer number) warns and uses 1', async () => {
    const result = await loadSettings(await storageWith('{ "formatVersion": "x" }'), PATH);

    expect(result.settings.formatVersion).toBe(1);
    expect(result.warnings[0]).toMatchObject({ code: 'invalid_value', path: 'formatVersion' });
  });

  it('keeps unknown keys', async () => {
    const result = await loadSettings(
      await storageWith('{ "zoom": 3, "nested": { "a": [1] } }'),
      PATH,
    );

    expect(result.settings.zoom).toBe(3);
    expect(result.settings.nested).toEqual({ a: [1] });
    expect(result.warnings).toEqual([]);
  });

  it('an old file without exportFolders reads without warnings and without the key', async () => {
    const result = await loadSettings(
      await storageWith('{ "formatVersion": 1, "theme": "light" }'),
      PATH,
    );

    expect(result.warnings).toEqual([]);
    expect('exportFolders' in result.settings).toBe(false);
  });

  it('reads exportFolders', async () => {
    const text = JSON.stringify({ exportFolders: { '/p/a': '/out/a', '/p/b': '/out/b' } });
    const result = await loadSettings(await storageWith(text), PATH);

    expect(result.settings.exportFolders).toEqual({ '/p/a': '/out/a', '/p/b': '/out/b' });
    expect(result.warnings).toEqual([]);
  });

  it.each([['"x"'], ['[]'], ['null'], ['{ "/p/a": 5 }']])(
    'invalid exportFolders %s: warning and no folders',
    async (value) => {
      const result = await loadSettings(
        await storageWith(`{ "theme": "light", "exportFolders": ${value} }`),
        PATH,
      );

      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toMatchObject({ code: 'invalid_value', path: 'exportFolders' });
      expect(result.settings.exportFolders).toBeUndefined();
      expect(result.settings.theme).toBe('light');
    },
  );

  it('does not mutate DEFAULT_SETTINGS through the returned object', async () => {
    const result = await loadSettings(await storageWith(), PATH);

    result.settings.theme = 'light';
    expect(DEFAULT_SETTINGS.theme).toBe('dark');
  });
});

describe('saveSettings', () => {
  const sample: Settings = {
    formatVersion: 1,
    language: 'uk',
    theme: 'system',
    autosave: false,
    projectsRoot: '/home/me/projects',
  };

  it('round-trips with deep equality and no warnings', async () => {
    const storage = await storageWith();

    await saveSettings(storage, PATH, sample);
    const result = await loadSettings(storage, PATH);

    expect(result.settings).toEqual(sample);
    expect(result.warnings).toEqual([]);
  });

  it('round-trips the defaults', async () => {
    const storage = await storageWith();

    await saveSettings(storage, PATH, { ...DEFAULT_SETTINGS });
    expect((await loadSettings(storage, PATH)).settings).toEqual(DEFAULT_SETTINGS);
  });

  it('writes the exact text: contract key order, 2 spaces, LF, final newline', async () => {
    const storage = await storageWith();

    await saveSettings(storage, PATH, sample);
    const expected =
      '{\n' +
      '  "formatVersion": 1,\n' +
      '  "language": "uk",\n' +
      '  "theme": "system",\n' +
      '  "autosave": false,\n' +
      '  "projectsRoot": "/home/me/projects"\n' +
      '}\n';

    expect(await storage.readText(PATH)).toBe(expected);
  });

  it('writes null values and unknown keys after known ones, sorted by code unit', async () => {
    const storage = await storageWith();

    await saveSettings(storage, PATH, {
      ...DEFAULT_SETTINGS,
      zeta: [1, 2],
      Beta: 'b',
      '10': true,
      alpha: { k: 'v' },
    });
    const expected =
      '{\n' +
      '  "formatVersion": 1,\n' +
      '  "language": null,\n' +
      '  "theme": "dark",\n' +
      '  "autosave": true,\n' +
      '  "projectsRoot": null,\n' +
      '  "10": true,\n' +
      '  "Beta": "b",\n' +
      '  "alpha": {\n' +
      '    "k": "v"\n' +
      '  },\n' +
      '  "zeta": [\n' +
      '    1,\n' +
      '    2\n' +
      '  ]\n' +
      '}\n';

    expect(await storage.readText(PATH)).toBe(expected);
  });

  it('exportFolders and unknown keys survive load -> save -> load', async () => {
    const storage = await storageWith(
      '{ "zoom": 3, "exportFolders": { "/p/a": "/out/a" }, "flags": { "x": [true] } }',
    );
    const { settings } = await loadSettings(storage, PATH);

    await saveSettings(storage, PATH, {
      ...settings,
      exportFolders: { ...settings.exportFolders, '/p/b': '/out/b' },
    });
    const again = await loadSettings(storage, PATH);

    expect(again.settings).toEqual({
      ...DEFAULT_SETTINGS,
      zoom: 3,
      flags: { x: [true] },
      exportFolders: { '/p/a': '/out/a', '/p/b': '/out/b' },
    });
    expect(again.warnings).toEqual([]);
    const text = await storage.readText(PATH);

    expect(text.indexOf('"exportFolders"')).toBeGreaterThan(text.indexOf('"projectsRoot"'));
    expect(text.indexOf('"exportFolders"')).toBeLessThan(text.indexOf('"flags"'));
  });

  it('unknown keys survive load -> save -> load', async () => {
    const storage = await storageWith('{ "theme": "light", "zoom": 3, "flags": { "x": [true] } }');
    const { settings } = await loadSettings(storage, PATH);

    await saveSettings(storage, PATH, settings);
    const again = await loadSettings(storage, PATH);

    expect(again.settings).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'light',
      zoom: 3,
      flags: { x: [true] },
    });
    expect(again.warnings).toEqual([]);
  });

  it('a failed write rejects with StorageError and keeps the old file', async () => {
    const storage = await storageWith();

    await saveSettings(storage, PATH, sample);
    const before = await storage.readText(PATH);

    storage.failNextWrite();
    const failed = saveSettings(storage, PATH, { ...sample, theme: 'light' });

    await expect(failed).rejects.toBeInstanceOf(StorageError);
    await expect(failed).rejects.toMatchObject({ code: 'io' });
    expect(await storage.readText(PATH)).toBe(before);
  });

  it('does not create the missing folder: not_found is propagated', async () => {
    const storage = new MemoryStorage();

    await expect(saveSettings(storage, PATH, sample)).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(await storage.exists('/cfg')).toBe(false);
  });
});

function flakyRead(): ScriptedStorage<MemoryStorage> {
  return new ScriptedStorage(new MemoryStorage());
}

describe('saveSettings keeps what this build could not use', () => {
  const FOREIGN = JSON.stringify({
    formatVersion: 1,
    language: 'de',
    theme: 'sepia',
    autosave: true,
    projectsRoot: '/work',
    zoom: 3,
  });

  async function fileOf(storage: StorageAdapter): Promise<Record<string, unknown>> {
    return JSON.parse(await storage.readText(PATH)) as Record<string, unknown>;
  }

  it('an unrelated change leaves values it did not understand in the file', async () => {
    const storage = await storageWith(FOREIGN);
    const { settings, warnings } = await loadSettings(storage, PATH);

    expect(settings.language).toBeNull();
    expect(settings.theme).toBe('dark');
    expect(warnings.map((warning) => warning.path)).toEqual(['language', 'theme']);
    await saveSettings(storage, PATH, { ...settings, autosave: false });
    expect(await fileOf(storage)).toEqual({
      formatVersion: 1,
      language: 'de',
      theme: 'sepia',
      autosave: false,
      projectsRoot: '/work',
      zoom: 3,
    });
  });

  it('a key the user changed is written; the other held key stays as it was', async () => {
    const storage = await storageWith(FOREIGN);
    const { settings } = await loadSettings(storage, PATH);

    await saveSettings(storage, PATH, { ...settings, language: 'uk' });
    expect(await fileOf(storage)).toMatchObject({ language: 'uk', theme: 'sepia' });
    // Changing it back to the stand-in value is still the user's choice, not the file's old value.
    await saveSettings(storage, PATH, { ...settings, language: null });
    expect(await fileOf(storage)).toMatchObject({ language: null, theme: 'sepia' });
  });

  it('the notes survive the spread App does and never become a key', async () => {
    const storage = await storageWith(FOREIGN);
    const { settings } = await loadSettings(storage, PATH);
    const patched = { ...settings, ...{ autosave: false } };

    expect(Object.keys(patched).sort()).toEqual(Object.keys(settings).sort());
    expect(Object.getOwnPropertySymbols(patched)).toEqual([]);
    await saveSettings(storage, PATH, patched);
    expect(Object.keys(await fileOf(storage)).sort()).toEqual(
      ['formatVersion', 'language', 'theme', 'autosave', 'projectsRoot', 'zoom'].sort(),
    );
  });

  it('a healthy file still round-trips byte for byte', async () => {
    const storage = await storageWith();

    await saveSettings(storage, PATH, { ...DEFAULT_SETTINGS, theme: 'light' });
    const before = await storage.readText(PATH);
    const { settings } = await loadSettings(storage, PATH);

    await saveSettings(storage, PATH, settings);
    expect(await storage.readText(PATH)).toBe(before);
  });

  it('exportFolders is judged per entry: good ones act and stay, the bad one is put back', async () => {
    const storage = await storageWith(
      '{ "exportFolders": { "/p/a": "/out/a", "/p/bad": { "x": 1 }, "/p/b": "/out/b" } }',
    );
    const { settings, warnings } = await loadSettings(storage, PATH);

    expect(settings.exportFolders).toEqual({ '/p/a': '/out/a', '/p/b': '/out/b' });
    expect(warnings.map((warning) => warning.path)).toEqual(['exportFolders']);
    await saveSettings(storage, PATH, {
      ...settings,
      exportFolders: { ...settings.exportFolders, '/p/c': '/out/c' },
    });
    expect((await fileOf(storage)).exportFolders).toEqual({
      '/p/bad': { x: 1 },
      '/p/a': '/out/a',
      '/p/b': '/out/b',
      '/p/c': '/out/c',
    });
  });

  it('exportFolders: the user setting the same folder replaces the bad entry', async () => {
    const storage = await storageWith('{ "exportFolders": { "/p/bad": 5, "/p/a": "/out/a" } }');
    const { settings } = await loadSettings(storage, PATH);

    await saveSettings(storage, PATH, {
      ...settings,
      exportFolders: { ...settings.exportFolders, '/p/bad': '/out/new' },
    });
    expect((await fileOf(storage)).exportFolders).toEqual({
      '/p/bad': '/out/new',
      '/p/a': '/out/a',
    });
  });

  it('exportFolders that is not a map at all is put back until the user chooses a folder', async () => {
    const storage = await storageWith('{ "exportFolders": "oops" }');
    const { settings } = await loadSettings(storage, PATH);

    await saveSettings(storage, PATH, { ...settings, autosave: false });
    expect((await fileOf(storage)).exportFolders).toBe('oops');
    await saveSettings(storage, PATH, { ...settings, exportFolders: { '/p/a': '/out/a' } });
    expect((await fileOf(storage)).exportFolders).toEqual({ '/p/a': '/out/a' });
  });

  it('a read that failed once does not let the next save wipe the healthy file', async () => {
    const storage = flakyRead();

    await storage.mkdir('/cfg');
    await storage.writeText(
      PATH,
      JSON.stringify({ formatVersion: 1, language: 'ru', projectsRoot: '/work', zoom: 3 }),
    );
    storage.failOn('readText');
    const { settings, warnings } = await loadSettings(storage, PATH);

    expect(warnings.map((warning) => warning.code)).toEqual(['unreadable']);
    expect(settings).toEqual(DEFAULT_SETTINGS);
    await saveSettings(storage, PATH, { ...settings, theme: 'light' });
    expect(await fileOf(storage)).toEqual({
      formatVersion: 1,
      language: 'ru',
      theme: 'light',
      autosave: true,
      projectsRoot: '/work',
      zoom: 3,
    });
    // The theme is the user's now: going back to the default value is written, not undone.
    await saveSettings(storage, PATH, { ...settings, theme: 'dark' });
    expect(await fileOf(storage)).toMatchObject({ theme: 'dark', projectsRoot: '/work' });
  });

  it('an export folder added after a failed first read is written, the rest of the file stays', async () => {
    const storage = flakyRead();

    await storage.mkdir('/cfg');
    await storage.writeText(
      PATH,
      JSON.stringify({ formatVersion: 1, projectsRoot: '/work', exportFolders: { old: '/old' } }),
    );
    storage.failOn('readText');
    const { settings, warnings } = await loadSettings(storage, PATH);

    expect(warnings.map((warning) => warning.code)).toEqual(['unreadable']);
    await saveSettings(storage, PATH, { ...settings, exportFolders: { added: '/added' } });
    expect(await fileOf(storage)).toMatchObject({
      projectsRoot: '/work',
      exportFolders: { added: '/added' },
    });
  });

  it('a file that stays unreadable is written as before', async () => {
    const storage = flakyRead();

    await storage.mkdir('/cfg');
    await storage.writeText(PATH, JSON.stringify({ projectsRoot: '/work' }));
    storage.failOn('readText');
    const { settings } = await loadSettings(storage, PATH);

    storage.failOn('readText'); // the look before the save fails too
    await saveSettings(storage, PATH, { ...settings, theme: 'light' });
    expect(await fileOf(storage)).toMatchObject({ theme: 'light', projectsRoot: null });
  });

  it('own keys named __proto__ and constructor survive a merge after a failed read', async () => {
    const storage = flakyRead();

    await storage.mkdir('/cfg');
    await storage.writeText(PATH, JSON.stringify({ formatVersion: 1, projectsRoot: '/work' }));
    storage.failOn('readText');
    const { settings } = await loadSettings(storage, PATH);
    // JSON.parse makes `__proto__` an own key, as an in-memory value from a parsed file would be.
    const odd = JSON.parse('{ "__proto__": { "x": 1 }, "constructor": "c" }') as Record<
      string,
      unknown
    >;

    await saveSettings(storage, PATH, { ...settings, ...odd, theme: 'light' } as Settings);
    const written = await storage.readText(PATH);
    const parsed = JSON.parse(written) as Record<string, unknown>;

    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(parsed['__proto__']).toEqual({ x: 1 });
    expect(parsed['constructor']).toBe('c');
    expect(parsed).toMatchObject({ theme: 'light', projectsRoot: '/work' });
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
  });
});
