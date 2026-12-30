import { describe, expect, it } from 'vitest';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import en from './en.json';
import ru from './ru.json';
import uk from './uk.json';

const PLURAL = /_(zero|one|two|few|many|other)$/;
// The same plural forms as in locales.test.ts: en has one and other, ru and uk have one, few and many.
const FORMS = {
  en: ['one', 'other'],
  ru: ['one', 'few', 'many'],
  uk: ['one', 'few', 'many'],
} as const;

function flatten(source: object, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [keyName, value] of Object.entries(source)) {
    const key = prefix ? `${prefix}.${keyName}` : keyName;

    if (value !== null && typeof value === 'object') {
      Object.assign(out, flatten(value, key));
    } else {
      out[key] = value;
    }
  }

  return out;
}

const flat = { en: flatten(en), ru: flatten(ru), uk: flatten(uk) };

function baseOf(key: string) {
  return key.replace(PLURAL, '');
}

function bases(language: keyof typeof flat) {
  return [...new Set(Object.keys(flat[language]).map(baseOf))].sort();
}

function formsOf(language: keyof typeof flat, base: string) {
  return Object.keys(flat[language])
    .filter((keyName) => baseOf(keyName) === base && PLURAL.test(keyName))
    .map((keyName) => keyName.slice(base.length + 1))
    .sort();
}

describe('пространство contracts: паритет языков', () => {
  it('у ru и uk тот же набор ключей, что у en (формы числительных - по базовому ключу)', () => {
    expect(bases('ru')).toEqual(bases('en'));
    expect(bases('uk')).toEqual(bases('en'));
  });

  it('у каждого числительного ровно нужные формы языка', () => {
    const pluralBases = new Set(
      (['en', 'ru', 'uk'] as const).flatMap((locale) =>
        Object.keys(flat[locale])
          .filter((keyName) => PLURAL.test(keyName))
          .map(baseOf),
      ),
    );

    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const base of pluralBases) {
        expect(formsOf(language, base), `${language}: ${base}`).toEqual(
          [...FORMS[language]].sort(),
        );
      }
    }
  });

  it('подстановки {{…}} у каждого ключа те же, что у en (числительные - по базовому ключу)', () => {
    const namesOf = (value: unknown) =>
      [...String(value).matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((match) => match[1]!);
    const namesByBase = (language: keyof typeof flat, base: string) =>
      Object.keys(flat[language])
        .filter((keyName) => baseOf(keyName) === base)
        .flatMap((keyName) => namesOf(flat[language][keyName]));
    let seen = 0;

    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const [key, value] of Object.entries(flat[language])) {
        const want = [...new Set(namesByBase('en', baseOf(key)))].sort();

        expect([...new Set(namesOf(value))].sort(), `${language}: ${key}`).toEqual(want);
        seen += want.length;
      }
    }

    // control: the search for substitutions does find them
    expect(seen).toBeGreaterThan(100);
  });

  it('нет пустых значений', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const [key, value] of Object.entries(flat[language])) {
        expect(typeof value, `${language}: ${key}`).toBe('string');
        expect((value as string).trim(), `${language}: ${key}`).not.toBe('');
      }
    }
  });
});

/**
 * The keys of `ContractsMarkdownLabels` as dotted paths (`forms` by form) come from
 * src/export/contracts/labels.fixture.ts, not from the locales under check.
 */
const EXPORT_LABEL_KEYS: readonly string[] = Object.entries(RU_LABELS).flatMap(([key, value]) =>
  typeof value === 'string' ? [key] : Object.keys(value).map((childKey) => `${key}.${childKey}`),
);

describe('пространство contracts: подписи экспорта (CT-08, 66 ключей ContractsMarkdownLabels)', () => {
  it('66 ключей без повторов', () => {
    expect(new Set(EXPORT_LABEL_KEYS).size).toBe(66);
  });

  it('каждый ключ ContractsMarkdownLabels есть под export.* в трёх языках', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const key of EXPORT_LABEL_KEYS) {
        expect(typeof flat[language][`export.${key}`], `${language}: export.${key}`).toBe('string');
      }

      const extra = Object.keys(flat[language]).filter(
        (keyName) => keyName.startsWith('export.') && !EXPORT_LABEL_KEYS.includes(keyName.slice(7)),
      );

      expect(extra, `${language}: лишние ключи export.*`).toEqual([]);
    }
  });

  it('contracts.exportBlocked есть в трёх языках с {{schema}} и {{path}}', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      expect(flat[language]['exportBlocked'], language).toMatch(/\{\{schema\}\}.*\{\{path\}\}/);
    }
  });
});
