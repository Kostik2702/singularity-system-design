// @vitest-environment node
// Настройки (docs/test-plan.md §5, п.6 и п.7). Ожидания по контракту src/storage/settings (Settings, SettingsWarning)
// и docs/concept-and-poc-plan.md §9; значения по умолчанию написаны руками: язык «системный» (null), тёмная
// тема (§3), автосохранение включено (§9), папка проектов — по умолчанию платформы (null).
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

describe.each(BACKENDS)('настройки, $name', ({ name }) => {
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

  it('сохранённые настройки читаются теми же, без предупреждений', async () => {
    const { backend, file } = await open();

    await saveSettings(backend.adapter, file, CUSTOM);
    const loaded = await loadSettings(backend.adapter, file);

    expect(loaded.settings).toEqual(CUSTOM);
    expect(loaded.warnings).toEqual([]);
  });

  it('файл на диске: JSON с известными ключами в порядке контракта, 2 пробела, LF, перевод строки в конце', async () => {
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

  it('повторное сохранение заменяет файл целиком', async () => {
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

  it('нет файла: значения по умолчанию, предупреждений нет, файл не создаётся', async () => {
    const { backend, file } = await open();
    const loaded = await loadSettings(backend.adapter, file);

    expect(loaded.settings).toEqual(DEFAULTS);
    expect(loaded.warnings).toEqual([]);
    expect(await backend.adapter.exists(file)).toBe(false);
    expect(await backend.adapter.list(backend.root)).toEqual([]);
  });

  it('значения по умолчанию — свежая копия: правка результата не портит следующую загрузку', async () => {
    const { backend, file } = await open();
    const first = await loadSettings(backend.adapter, file);

    first.settings.theme = 'light';
    first.settings['extra'] = 1;
    first.warnings.push({ code: 'unreadable', message: 'x' });
    const second = await loadSettings(backend.adapter, file);

    expect(second.settings).toEqual(DEFAULTS);
    expect(second.warnings).toEqual([]);
  });

  it('частичный файл: недостающие ключи по умолчанию, без предупреждений', async () => {
    const { backend, file } = await open();

    await backend.adapter.writeText(file, '{"formatVersion":1,"theme":"system"}');
    const loaded = await loadSettings(backend.adapter, file);

    expect(loaded.settings).toEqual({ ...DEFAULTS, theme: 'system' });
    expect(loaded.warnings).toEqual([]);
  });

  it('неизвестные ключи переживают чтение и запись', async () => {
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
    // Известные ключи идут первыми, неизвестные по порядку кодовых единиц.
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

  describe('повреждённый файл не роняет загрузку', () => {
    it.each([
      ['не JSON', 'this is { not json', 'invalid_json'],
      ['пустой файл', '', 'invalid_json'],
      ['оборванный JSON', '{"formatVersion":1,"theme":"da', 'invalid_json'],
      ['массив', '[1,2]', 'invalid_shape'],
      ['число', '42', 'invalid_shape'],
      ['null', 'null', 'invalid_shape'],
      ['строка', '"dark"', 'invalid_shape'],
    ])('%s: настройки по умолчанию и предупреждение %s', async (_label, text, code) => {
      const { backend, file } = await open();

      await backend.adapter.writeText(file, text);
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(DEFAULTS);
      expect(loaded.warnings.map((warning) => warning.code)).toEqual([code]);
      expect(loaded.warnings[0]?.message.length).toBeGreaterThan(0);
      // Чтение ничего не записывает: битый файл остаётся как был, для разбора.
      expect(await backend.readRaw(file)).toBe(text);
    });

    it('formatVersion новее поддерживаемой: настройки по умолчанию и newer_version', async () => {
      const { backend, file } = await open();

      await backend.adapter.writeText(file, '{"formatVersion":2,"theme":"light"}');
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(DEFAULTS);
      expect(loaded.warnings.map((warning) => warning.code)).toEqual(['newer_version']);
    });

    it('неверное значение одного ключа: он по умолчанию, остальные сохранены, invalid_value с путём', async () => {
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

    it('на месте файла настроек папка: не бросает, настройки по умолчанию, предупреждение unreadable', async () => {
      const { backend, file } = await open();

      await backend.adapter.mkdir(file);
      const loaded = await loadSettings(backend.adapter, file);

      expect(loaded.settings).toEqual(DEFAULTS);
      expect(loaded.warnings.map((warning) => warning.code)).toEqual(['unreadable']);
    });
  });

  describe('атомарность записи настроек', () => {
    it('отказ записи: ошибка наружу, прежний файл цел и читается без предупреждений', async () => {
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

    it('отказ первой записи: файла нет, загрузка даёт умолчания', async () => {
      const { backend, file, faulty } = await open();

      failWriteAt(faulty, 1);
      await expect(saveSettings(faulty, file, CUSTOM)).rejects.toBeInstanceOf(StorageError);
      expect(await backend.adapter.exists(file)).toBe(false);
      expect((await loadSettings(backend.adapter, file)).settings).toEqual(DEFAULTS);
    });
  });

  describe('отрицательные случаи записи', () => {
    it('папка для файла настроек отсутствует: StorageError not_found, папка не создана', async () => {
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
