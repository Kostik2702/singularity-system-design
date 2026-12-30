import { describe, expect, it } from 'vitest';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import {
  flattenTranslations,
  hasSchemaPlaceholder,
  keysSayingSchema,
} from '@/i18n/locales/test-support';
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

const flat = {
  en: flattenTranslations(en),
  ru: flattenTranslations(ru),
  uk: flattenTranslations(uk),
};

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

describe('contracts namespace: language parity', () => {
  it('ru and uk have the same set of keys as en (plural forms go by the base key)', () => {
    expect(bases('ru')).toEqual(bases('en'));
    expect(bases('uk')).toEqual(bases('en'));
  });

  it('every plural has exactly the forms its language needs', () => {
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

  it('every key has the same {{…}} placeholders as in en (plurals go by the base key)', () => {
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

    // Control: the search for substitutions does find them
    expect(seen).toBeGreaterThan(100);
  });

  it('en: no text says "schema" outside a placeholder', () => {
    const offendingKeys = keysSayingSchema(flat.en);

    // Without texts or a placeholder to skip, an empty list would prove nothing
    expect(Object.keys(flat.en).length, 'no texts found').toBeGreaterThan(0);
    expect(hasSchemaPlaceholder(flat.en), 'no "{{schema}}" placeholder').toBe(true);
    expect(offendingKeys).toEqual([]);
  });

  it('there are no empty values', () => {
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

describe('contracts namespace: export labels (ContractsMarkdownLabels keys)', () => {
  it('66 keys without duplicates', () => {
    expect(new Set(EXPORT_LABEL_KEYS).size).toBe(66);
  });

  it('every ContractsMarkdownLabels key is under export.* in all three languages', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      for (const key of EXPORT_LABEL_KEYS) {
        expect(typeof flat[language][`export.${key}`], `${language}: export.${key}`).toBe('string');
      }

      const extra = Object.keys(flat[language]).filter(
        (keyName) => keyName.startsWith('export.') && !EXPORT_LABEL_KEYS.includes(keyName.slice(7)),
      );

      expect(extra, `${language}: extra export.* keys`).toEqual([]);
    }
  });

  it('contracts.exportBlocked exists in all three languages with {{schema}} and {{path}}', () => {
    for (const language of ['en', 'ru', 'uk'] as const) {
      expect(flat[language]['exportBlocked'], language).toMatch(/\{\{schema\}\}.*\{\{path\}\}/);
    }
  });
});
