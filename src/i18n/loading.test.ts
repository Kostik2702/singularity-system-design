// Загрузка файлов перевода. Общая подготовка (vitest-setup.ts) сюда не дотягивается: каждый тест
// берёт свежую копию модуля, а она при импорте собирает хранилище i18next заново, только с en.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type IndexModule = typeof import('./index');

/** Файл перевода, который приходит, отказывает или молчит по команде теста. */
function file(language: 'ru' | 'uk', save: string) {
  let arrive!: () => void;
  let refuse!: () => void;
  const gate = new Promise<void>((resolve, reject) => {
    arrive = resolve;
    refuse = () => reject(new Error('404'));
  });

  gate.catch(() => {}); // отказать можно раньше, чем файл успели запросить
  const requested = vi.fn();

  vi.doMock(`./locales/${language}.json`, async () => {
    requested();
    await gate;

    return { default: { common: { save } } };
  });

  return { arrive, refuse, requested };
}

let ru: ReturnType<typeof file>;
let uk: ReturnType<typeof file>;
let i18nModule: IndexModule;

function screen() {
  return [i18nModule.i18n.t('common.save'), document.documentElement.lang];
}

// Дать `import()` и его продолжениям дойти до конца.
function settle() {
  return vi.dynamicImportSettled();
}

beforeEach(async () => {
  window.history.replaceState({}, '', '/');
  vi.resetModules();
  ru = file('ru', 'Сохранить');
  uk = file('uk', 'Зберегти');
  i18nModule = await import('./index');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock('./locales/ru.json');
  vi.doUnmock('./locales/uk.json');
});

describe('загрузка перевода', () => {
  it('при импорте на экране en, файлы ru и uk не запрошены', () => {
    expect(i18nModule.i18n.hasResourceBundle('ru', 'translation')).toBe(false);
    expect(i18nModule.i18n.hasResourceBundle('uk', 'translation')).toBe(false);
    expect(screen()).toEqual(['Save', 'en']);
    expect(ru.requested).not.toHaveBeenCalled();
    expect(uk.requested).not.toHaveBeenCalled();
  });

  it('до прихода файла прежние строки и lang, потом новые', async () => {
    const chosen = i18nModule.setLanguage('ru');

    await vi.waitFor(() => expect(ru.requested).toHaveBeenCalled());
    expect(screen()).toEqual(['Save', 'en']);
    ru.arrive();
    await chosen;
    expect(screen()).toEqual(['Сохранить', 'ru']);
  });

  it('последний выбор побеждает, даже если его файл пришёл раньше', async () => {
    const first = i18nModule.setLanguage('ru');
    const second = i18nModule.setLanguage('uk');

    uk.arrive();
    await second;
    expect(screen()).toEqual(['Зберегти', 'uk']);
    ru.arrive();
    await first;
    await settle();
    expect(screen()).toEqual(['Зберегти', 'uk']);
  });

  it('загруженный язык после нового выбора не перебивает его', async () => {
    const first = i18nModule.setLanguage('ru');

    await i18nModule.setLanguage('en');
    ru.arrive();
    await first;
    expect(screen()).toEqual(['Save', 'en']);
  });

  it('уже загруженный язык включается в том же вызове и без файла', async () => {
    const loaded = i18nModule.setLanguage('ru');

    ru.arrive();
    await loaded;
    void i18nModule.setLanguage('en');
    expect(screen()).toEqual(['Save', 'en']);
    void i18nModule.setLanguage('ru');
    expect(screen()).toEqual(['Сохранить', 'ru']);
    expect(ru.requested).toHaveBeenCalledTimes(1);
  });

  it('отказ не выходит наружу, на экране прежний язык, причина в консоли', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loaded = i18nModule.setLanguage('uk');

    uk.arrive();
    await loaded;
    const failed = i18nModule.setLanguage('ru');

    ru.refuse();
    await expect(failed).resolves.toBeUndefined();
    expect(screen()).toEqual(['Зберегти', 'uk']);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"ru"'), expect.anything());
  });

  it('предел: 2999 мс ещё ждём, на 3000 мс идём дальше на прежнем языке', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.useFakeTimers();
    let done = false;

    void i18nModule.setLanguage('ru', i18nModule.STARTUP_LIMIT_MS).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(screen()).toEqual(['Save', 'en']);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('второе ожидание того же файла не удваивает предел', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.useFakeTimers();
    void i18nModule.setLanguage('ru', i18nModule.STARTUP_LIMIT_MS);
    await vi.advanceTimersByTimeAsync(3000);
    let done = false;

    void i18nModule.setLanguage('ru', i18nModule.STARTUP_LIMIT_MS).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('опоздавший файл экран не меняет, а следующий выбор мгновенный', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.useFakeTimers();
    const late = i18nModule.setLanguage('ru', i18nModule.STARTUP_LIMIT_MS);

    await vi.advanceTimersByTimeAsync(3000);
    await late;
    vi.useRealTimers();
    ru.arrive();
    await vi.waitFor(() =>
      expect(i18nModule.i18n.hasResourceBundle('ru', 'translation')).toBe(true),
    );
    expect(screen()).toEqual(['Save', 'en']);
    void i18nModule.setLanguage('ru');
    expect(screen()).toEqual(['Сохранить', 'ru']);
    expect(ru.requested).toHaveBeenCalledTimes(1);
  });

  it('без предела ждёт дольше 3 с', async () => {
    vi.useFakeTimers();
    let done = false;

    void i18nModule.setLanguage('ru').then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(done).toBe(false);
  });

  it('initI18n не называет язык, строк которого нет', () => {
    i18nModule.initI18n('ru');
    expect(screen()).toEqual(['Save', 'en']);
  });
});
