// @vitest-environment node
// Settings against values typed by hand: language follows the system (null), dark theme, autosave on,
// the projects folder is the platform default (null). See docs/code/storage.md, "Settings file".
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Settings } from '@/common/types/storage/settings';
import { loadSettings, saveSettings } from '@/storage/settings';
import { StorageError } from '@/storage/errors';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import {
  BACKENDS,
  createBackend,
  failWriteAt,
  json,
  leftoverTempDirs,
  type Backend,
} from './support';

const opened: Backend[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((backend) => backend.cleanup()));
});

afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

const DEFAULTS = {
  formatVersion: 1,
  language: null,
  theme: 'dark',
  autosave: true,
  projectsRoot: null,
};

const CUSTOM: Settings = {
  formatVersion: 1,
  language: 'uk',
  theme: 'light',
  autosave: false,
  projectsRoot: '/Users/me/Docs/schemas',
};

describe.each(BACKENDS)('settings, $name', ({ name }) => {
  async function open(): Promise<{ backend: Backend; file: string; faulty: ScriptedStorage }> {
    let faulty: ScriptedStorage | undefined;
    const backend = await createBackend(name, (inner) => {
      faulty = new ScriptedStorage(inner);

      return faulty;
    });

    opened.push(backend);

    if (faulty === undefined) {
      throw new Error('wrapper was not installed');
    }

    return { backend, file: backend.adapter.join(backend.root, 'settings.json'), faulty };
  }

  it('saved settings are read back the same, with no warnings', async () => {
    const { backend, file } = await open();

    await saveSettings(backend.adapter, file, CUSTOM);
    const loaded = await loadSettings(backend.adapter, file);

    expect(loaded.settings).toEqual(CUSTOM);
    expect(loaded.warnings).toEqual([]);
  });

  it('the file on disk: JSON with known keys in contract order, 2 spaces, LF, a newline at the end', async () => {
    const { backend, file } = await open();

    await saveSettings(backend.adapter, file, CUSTOM);
    expect(await backend.readRaw(file)).toBe(
      '{\n' +
        '  "formatVersion": 1,\n' +
        '  "language": "uk",\n' +
        '  "theme": "light",\n' +
        '  "autosave": false,\n' +
        '  "projectsRoot": "/Users/me/Docs/schemas"\n' +
        '}\n',
    );
  });

  it('saving again replaces the file as a whole', async () => {
    const { backend, file } = await open();

    await saveSettings(backend.adapter, file, {
      ...CUSTOM,
      projectsRoot: '/a/very/long/path/that/goes/on/and/on',
    });
    await saveSettings(backend.adapter, file, { ...CUSTOM, projectsRoot: null });
    expect(json(await backend.readRaw(file))).toEqual({ ...CUSTOM, projectsRoot: null });
    expect((await backend.adapter.list(backend.root)).map((entry) => entry.name)).toEqual([
      'settings.json',
    ]);
  });

  it('no file: default values, no warnings, the file is not created', async () => {
    const { backend, file } = await open();
    const loaded = await loadSettings(backend.adapter, file);

    expect(loaded.settings).toEqual(DEFAULTS);
    expect(loaded.warnings).toEqual([]);
    expect(await backend.adapter.exists(file)).toBe(false);
    expect(await backend.adapter.list(backend.root)).toEqual([]);
  });

  it('default values are a fresh copy: editing the result does not spoil the next load', async () => {
    const { backend, file } = await open();
    const first = await loadSettings(backend.adapter, file);

    first.settings.theme = 'light';
    first.settings['extra'] = 1;
    first.warnings.push({ code: 'unreadable', message: 'x' });
    const second = await loadSettings(backend.adapter, file);

    expect(second.settings).toEqual(DEFAULTS);
    expect(second.warnings).toEqual([]);
  });

  it('a partial file: missing keys get defaults, with no warnings', async () => {
    const { backend, file } = await open();

    await backend.adapter.writeText(file, '{"formatVersion":1,"theme":"system"}');
    const loaded = await loadSettings(backend.adapter, file);

    expect(loaded.settings).toEqual({ ...DEFAULTS, theme: 'system' });
    expect(loaded.warnings).toEqual([]);
  });

  it('unknown keys survive a read and a write', async () => {
    const { backend, file } = await open();

    await backend.adapter.writeText(
      file,
      '{"formatVersion":1,"zeta":{"deep":[1,2]},"theme":"light","alpha":"keep","7":true}',
    );
    const loaded = await loadSettings(backend.adapter, file);

    expect(loaded.settings['zeta']).toEqual({ deep: [1, 2] });
    expect(loaded.settings['alpha']).toBe('keep');
    expect(loaded.settings['7']).toBe(true);
    await saveSettings(backend.adapter, file, loaded.settings);
    const written = json(await backend.readRaw(file));

    expect(written).toEqual({
      formatVersion: 1,
      language: null,
      theme: 'light',
      autosave: true,
      projectsRoot: null,
      zeta: { deep: [1, 2] },
      alpha: 'keep',
      '7': true,
    });
    // Known keys go first, unknown ones in the order of code units.
    const rawKeys = [...(await backend.readRaw(file)).matchAll(/^ {2}"([^"]+)":/gm)].map(
      (match) => match[1],
    );

    expect(rawKeys).toEqual([
      'formatVersion',
      'language',
      'theme',
      'autosave',
      'projectsRoot',
      '7',
      'alpha',
      'zeta',
    ]);
  });

  describe('a damaged file does not break loading', () => {
    it.each([
      ['not JSON', 'this is { not json', 'invalid_json'],
      ['empty file', '', 'invalid_json'],
      ['truncated JSON', '{"formatVersion":1,"theme":"da', 'invalid_json'],
      ['array', '[1,2]', 'invalid_shape'],
      ['a number', '42', 'invalid_shape'],
      ['null', 'null', 'invalid_shape'],
      ['string', '"dark"', 'invalid_shape'],
    ])('%s: default settings and the warning %s', async (_label, text, code) => {
      const { backend, file } = await open();

      await backend.adapter.writeText(file, text);
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(DEFAULTS);
      expect(loaded.warnings.map((warning) => warning.code)).toEqual([code]);
      expect(loaded.warnings[0]?.message.length).toBeGreaterThan(0);
      // Reading writes nothing: a broken file stays as it was, to be examined.
      expect(await backend.readRaw(file)).toBe(text);
    });

    it('formatVersion newer than supported: default settings and newer_version', async () => {
      const { backend, file } = await open();

      await backend.adapter.writeText(file, '{"formatVersion":2,"theme":"light"}');
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(DEFAULTS);
      expect(loaded.warnings.map((warning) => warning.code)).toEqual(['newer_version']);
    });

    it('a wrong value of one key: it gets the default, the rest are kept, invalid_value with the path', async () => {
      const { backend, file } = await open();

      await backend.adapter.writeText(
        file,
        '{"formatVersion":1,"language":"fr","theme":"neon","autosave":"yes","projectsRoot":5}',
      );
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(DEFAULTS);
      expect(loaded.warnings.map((warning) => [warning.code, warning.path])).toEqual([
        ['invalid_value', 'language'],
        ['invalid_value', 'theme'],
        ['invalid_value', 'autosave'],
        ['invalid_value', 'projectsRoot'],
      ]);

      await backend.adapter.writeText(
        file,
        '{"formatVersion":1,"language":"ru","theme":"neon","autosave":false}',
      );
      const mixed = await loadSettings(backend.adapter, file);

      expect(mixed.settings).toEqual({ ...DEFAULTS, language: 'ru', autosave: false });
      expect(mixed.warnings.map((warning) => [warning.code, warning.path])).toEqual([
        ['invalid_value', 'theme'],
      ]);
    });

    it('a folder in place of the settings file: no throw, default settings, an unreadable warning', async () => {
      const { backend, file } = await open();

      await backend.adapter.mkdir(file);
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(DEFAULTS);
      expect(loaded.warnings.map((warning) => warning.code)).toEqual(['unreadable']);
    });
  });

  describe('atomic settings write', () => {
    it('a failed write: the error surfaces, the earlier file is intact and reads with no warnings', async () => {
      const { backend, file, faulty } = await open();

      await saveSettings(faulty, file, CUSTOM);
      const before = await backend.readRaw(file);

      failWriteAt(faulty, 1);
      let caught: unknown;

      try {
        await saveSettings(faulty, file, { ...CUSTOM, theme: 'dark', autosave: true });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(StorageError);
      expect((caught as StorageError).code).toBe('io');
      expect(await backend.readRaw(file)).toBe(before);
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(CUSTOM);
      expect(loaded.warnings).toEqual([]);
      expect((await backend.adapter.list(backend.root)).map((entry) => entry.name)).toEqual([
        'settings.json',
      ]);
    });

    it('the first write fails: there is no file, loading gives the defaults', async () => {
      const { backend, file, faulty } = await open();

      failWriteAt(faulty, 1);
      await expect(saveSettings(faulty, file, CUSTOM)).rejects.toBeInstanceOf(StorageError);
      expect(await backend.adapter.exists(file)).toBe(false);
      expect((await loadSettings(backend.adapter, file)).settings).toEqual(DEFAULTS);
    });
  });

  describe('negative write cases', () => {
    it('the folder for the settings file is missing: StorageError not_found, the folder is not created', async () => {
      const { backend } = await open();
      const file = backend.adapter.join(backend.root, 'missing-dir', 'settings.json');
      let caught: unknown;

      try {
        await saveSettings(backend.adapter, file, CUSTOM);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(StorageError);
      expect((caught as StorageError).code).toBe('not_found');
      expect(await backend.adapter.exists(backend.adapter.join(backend.root, 'missing-dir'))).toBe(
        false,
      );
    });
  });
});
