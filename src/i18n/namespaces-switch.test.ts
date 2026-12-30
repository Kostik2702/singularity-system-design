import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';

type Lang = 'en' | 'ru' | 'uk';
const TITLE: Record<Lang, string> = { en: 'Contracts', ru: 'Контракты', uk: 'Контракти' };
const LANGS: Lang[] = ['en', 'ru', 'uk'];

let reads: Lang[];
let held: Partial<Record<Lang, { resolve(): void; reject(): void }>>;
let mod: typeof import('./index');
let seen: string[];

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Запрос дошёл до файла: под нагрузкой `import()` занимает больше одного тика. */
function asked(lng: Lang) {
  return vi.waitFor(() => expect(held[lng]).toBeDefined());
}

/** Файл контрактов языка: задерживается до `held[lng]`, остальные приходят сразу. */
function mockFiles(delayed: readonly Lang[]): void {
  for (const lng of LANGS) {
    vi.doMock(`./locales/contracts/${lng}.json`, async () => {
      reads.push(lng);

      if (delayed.includes(lng)) {
        await new Promise<void>((resolve, reject) => {
          held[lng] = { resolve, reject: () => reject(new Error('refused')) };
        });
      }

      return { default: { view: { title: TITLE[lng] } } };
    });
  }
}

/** Свежие копии модулей: основные файлы всех языков загружены, вид контрактов открыт на en. */
async function open(delayed: readonly Lang[], viewOpen = true): Promise<void> {
  mockFiles(delayed);
  mod = await import('./index');
  await mod.setLanguage('ru');
  await mod.setLanguage('uk');
  await mod.setLanguage('en');

  if (viewOpen) {
    await mod.ensureContractsNamespace();
  }

  seen = [];
  i18next.on('languageChanged', (lng) => seen.push(lng));
}

function title() {
  return (mod.i18n.t as (key: string, options: object) => string)('view.title', {
    ns: 'contracts',
  });
}

beforeEach(() => {
  vi.resetModules();
  i18next.off('languageChanged');
  reads = [];
  held = {};
});
afterEach(() => vi.restoreAllMocks());

describe('смена языка и файл контрактов (SSD-900)', () => {
  it('вид не открывали: язык меняется в том же вызове, файлы контрактов не читаются', async () => {
    await open(['uk'], false);
    void mod.setLanguage('uk');
    expect(mod.i18n.language).toBe('uk');
    expect(reads).toEqual([]);
  });

  it('основной файл загружен, контрактов нет: язык прежний, пока файл не пришёл', async () => {
    await open(['uk']);
    const done = mod.setLanguage('uk');

    await asked('uk');
    expect(mod.i18n.language).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    held.uk!.resolve();
    await done;
    expect(title()).toBe('Контракти');
    expect(seen).toEqual(['uk']);
    void mod.setLanguage('en');
    expect(mod.i18n.language).toBe('en');
    void mod.setLanguage('uk');
    expect(mod.i18n.language).toBe('uk');
    expect(reads.filter((lng) => lng === 'uk')).toHaveLength(1);
  });

  it.each<[Lang, string[]]>([
    ['uk', ['uk']],
    ['en', ['en']],
  ])('ru, затем %s, файлы в обратном порядке: остаётся последний', async (second, changes) => {
    await open(['ru', 'uk']);
    const first = mod.setLanguage('ru');
    const last = mod.setLanguage(second);

    await asked('ru');

    if (second === 'uk') {
      await asked('uk');
    }

    held.uk?.resolve();
    await flush();
    held.ru!.resolve();
    await Promise.all([first, last]);
    await flush();
    expect(mod.i18n.language).toBe(second);
    expect(document.documentElement.lang).toBe(second);
    expect(seen).toEqual(changes);
  });

  it('отказ файла: язык меняется, строки английские, одно чтение и одна запись', async () => {
    await open(['uk']);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const done = mod.setLanguage('uk');

    await asked('uk');
    held.uk!.reject();
    await done;
    await flush();
    expect(mod.i18n.language).toBe('uk');
    expect(title()).toBe('Contracts');
    expect(reads.filter((lng) => lng === 'uk')).toHaveLength(1);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]![0]).toContain('"uk"');
  });

  it('отказ после changeLanguage в обход setLanguage принят: одна запись', async () => {
    await open(['uk']);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await mod.i18n.changeLanguage('uk');
    await asked('uk');
    held.uk!.reject();
    await flush();
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('экспорт при отказе файла языка отклоняется, когда английские строки уже есть', async () => {
    await open(['en', 'uk'], false);
    await mod.setLanguage('uk');
    let outcome = 'pending';

    mod.ensureContractsNamespace().catch(() => {
      outcome = `rejected, en=${String(mod.i18n.hasResourceBundle('en', 'contracts'))}`;
    });
    await asked('uk');
    held.uk!.reject();
    await flush();
    expect(outcome).toBe('pending');
    await asked('en');
    held.en!.resolve();
    await flush();
    expect(outcome).toBe('rejected, en=true');
  });
});
