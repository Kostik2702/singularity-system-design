// See docs/code/testing.md, "src/i18n: loading of translation files".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type IndexModule = typeof import('./index');

function file(language: 'ru' | 'uk', save: string) {
  let arrive!: () => void;
  let refuse!: () => void;
  const gate = new Promise<void>((resolve, reject) => {
    arrive = resolve;
    refuse = () => reject(new Error('404'));
  });

  gate.catch(() => {}); // A refusal may come before the file was asked for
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

// Lets `import()` and its continuations run to the end.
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

describe('translation loading', () => {
  it('on import en is on screen, the ru and uk files are not requested', () => {
    expect(i18nModule.i18n.hasResourceBundle('ru', 'translation')).toBe(false);
    expect(i18nModule.i18n.hasResourceBundle('uk', 'translation')).toBe(false);
    expect(screen()).toEqual(['Save', 'en']);
    expect(ru.requested).not.toHaveBeenCalled();
    expect(uk.requested).not.toHaveBeenCalled();
  });

  it('until the file arrives the former strings and lang, then the new ones', async () => {
    const chosen = i18nModule.setLanguage('ru');

    await vi.waitFor(() => expect(ru.requested).toHaveBeenCalled());
    expect(screen()).toEqual(['Save', 'en']);
    ru.arrive();
    await chosen;
    expect(screen()).toEqual(['Сохранить', 'ru']);
  });

  it('the last choice wins even if its file arrived earlier', async () => {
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

  it('a language loaded after a new choice does not override it', async () => {
    const first = i18nModule.setLanguage('ru');

    await i18nModule.setLanguage('en');
    ru.arrive();
    await first;
    expect(screen()).toEqual(['Save', 'en']);
  });

  it('an already loaded language switches on in the same call and without a file', async () => {
    const loaded = i18nModule.setLanguage('ru');

    ru.arrive();
    await loaded;
    void i18nModule.setLanguage('en');
    expect(screen()).toEqual(['Save', 'en']);
    void i18nModule.setLanguage('ru');
    expect(screen()).toEqual(['Сохранить', 'ru']);
    expect(ru.requested).toHaveBeenCalledTimes(1);
  });

  it('a refusal does not escape, the former language stays on screen, the reason is in the console', async () => {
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

  it('the limit: at 2999 ms still waiting, at 3000 ms moving on in the former language', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.useFakeTimers();
    let isDone = false;

    void i18nModule.setLanguage('ru', i18nModule.STARTUP_LIMIT_MS).then(() => {
      isDone = true;
    });

    await vi.advanceTimersByTimeAsync(2999);
    expect(isDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isDone).toBe(true);
    expect(screen()).toEqual(['Save', 'en']);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('a second wait for the same file does not double the limit', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.useFakeTimers();
    void i18nModule.setLanguage('ru', i18nModule.STARTUP_LIMIT_MS);
    await vi.advanceTimersByTimeAsync(3000);
    let isDone = false;

    void i18nModule.setLanguage('ru', i18nModule.STARTUP_LIMIT_MS).then(() => {
      isDone = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(isDone).toBe(true);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('a late file does not change the screen, and the next choice is instant', async () => {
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

  it('without a limit waits longer than 3 s', async () => {
    vi.useFakeTimers();
    let isDone = false;

    void i18nModule.setLanguage('ru').then(() => {
      isDone = true;
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(isDone).toBe(false);
  });

  it('initI18n does not name a language whose strings are missing', () => {
    i18nModule.initI18n('ru');
    expect(screen()).toEqual(['Save', 'en']);
  });
});
