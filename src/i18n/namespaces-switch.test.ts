import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import type { Language } from '@/common/types/i18n/languages';

const TITLE: Record<Language, string> = { en: 'Contracts', ru: 'Контракты', uk: 'Контракти' };
const LANGUAGES: Language[] = ['en', 'ru', 'uk'];

let reads: Language[];
let held: Partial<Record<Language, { resolve(): void; reject(): void }>>;
let i18nModule: typeof import('./index');
let seen: string[];

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** The request has reached the file: under load `import()` takes more than one tick. */
function asked(language: Language) {
  return vi.waitFor(() => expect(held[language]).toBeDefined());
}

/** The contracts file of a language waits for `held[language]`, the others arrive at once. */
function mockFiles(delayed: readonly Language[]): void {
  for (const language of LANGUAGES) {
    vi.doMock(`./locales/contracts/${language}.json`, async () => {
      reads.push(language);

      if (delayed.includes(language)) {
        await new Promise<void>((resolve, reject) => {
          held[language] = { resolve, reject: () => reject(new Error('refused')) };
        });
      }

      return { default: { view: { title: TITLE[language] } } };
    });
  }
}

/** Fresh module copies: the main files of all languages are loaded, the contracts view is opened on en. */
async function open(
  delayed: readonly Language[],
  { isViewOpen = true }: { isViewOpen?: boolean } = {},
): Promise<void> {
  mockFiles(delayed);
  i18nModule = await import('./index');
  await i18nModule.setLanguage('ru');
  await i18nModule.setLanguage('uk');
  await i18nModule.setLanguage('en');

  if (isViewOpen) {
    await i18nModule.ensureContractsNamespace();
  }

  seen = [];
  i18next.on('languageChanged', (language) => seen.push(language));
}

function title() {
  return (i18nModule.i18n.t as (key: string, options: object) => string)('view.title', {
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

describe('switching the language and the contracts file', () => {
  it('a view never opened: the language changes in the same call, contracts files are not read', async () => {
    await open(['uk'], { isViewOpen: false });
    void i18nModule.setLanguage('uk');
    expect(i18nModule.i18n.language).toBe('uk');
    expect(reads).toEqual([]);
  });

  it('main file loaded, no contracts one: the language stays until the file arrives', async () => {
    await open(['uk']);
    const done = i18nModule.setLanguage('uk');

    await asked('uk');
    expect(i18nModule.i18n.language).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    held.uk!.resolve();
    await done;
    expect(title()).toBe('Контракти');
    expect(seen).toEqual(['uk']);
    void i18nModule.setLanguage('en');
    expect(i18nModule.i18n.language).toBe('en');
    void i18nModule.setLanguage('uk');
    expect(i18nModule.i18n.language).toBe('uk');
    expect(reads.filter((language) => language === 'uk')).toHaveLength(1);
  });

  it.each<[Language, string[]]>([
    ['uk', ['uk']],
    ['en', ['en']],
  ])('ru, then %s, files in reverse order: the last one stays', async (second, changes) => {
    await open(['ru', 'uk']);
    const first = i18nModule.setLanguage('ru');
    const last = i18nModule.setLanguage(second);

    await asked('ru');

    if (second === 'uk') {
      await asked('uk');
    }

    held.uk?.resolve();
    await flush();
    held.ru!.resolve();
    await Promise.all([first, last]);
    await flush();
    expect(i18nModule.i18n.language).toBe(second);
    expect(document.documentElement.lang).toBe(second);
    expect(seen).toEqual(changes);
  });

  it('a failed file: the language changes, the strings are English, one read and one write', async () => {
    await open(['uk']);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const done = i18nModule.setLanguage('uk');

    await asked('uk');
    held.uk!.reject();
    await done;
    await flush();
    expect(i18nModule.i18n.language).toBe('uk');
    expect(title()).toBe('Contracts');
    expect(reads.filter((language) => language === 'uk')).toHaveLength(1);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]![0]).toContain('"uk"');
  });

  it('a failure after changeLanguage bypassing setLanguage is handled: one write', async () => {
    await open(['uk']);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await i18nModule.i18n.changeLanguage('uk');
    await asked('uk');
    held.uk!.reject();
    await flush();
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('export with a failed language file is rejected when the English strings are already there', async () => {
    await open(['en', 'uk'], { isViewOpen: false });
    await i18nModule.setLanguage('uk');
    let outcome = 'pending';

    i18nModule.ensureContractsNamespace().catch(() => {
      outcome = `rejected, en=${String(i18nModule.i18n.hasResourceBundle('en', 'contracts'))}`;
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
