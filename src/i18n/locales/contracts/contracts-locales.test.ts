import { describe, expect, it } from 'vitest';
import en from './en.json';
import ru from './ru.json';
import uk from './uk.json';
import { RU_LABELS } from '../../../export/contracts/labels.fixture';

const PLURAL = /_(zero|one|two|few|many|other)$/;
// Формы числительных те же, что в locales.test.ts: en - one/other, ru и uk - one/few/many.
const FORMS = {
  en: ['one', 'other'],
  ru: ['one', 'few', 'many'],
  uk: ['one', 'few', 'many'],
} as const;

function flatten(obj: object, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;

    if (v !== null && typeof v === 'object') {
      Object.assign(out, flatten(v, key));
    } else {
      out[key] = v;
    }
  }

  return out;
}

const flat = { en: flatten(en), ru: flatten(ru), uk: flatten(uk) };
const baseOf = (key: string) => key.replace(PLURAL, '');
const bases = (lang: keyof typeof flat) => [...new Set(Object.keys(flat[lang]).map(baseOf))].sort();
const formsOf = (lang: keyof typeof flat, base: string) =>
  Object.keys(flat[lang])
    .filter((k) => baseOf(k) === base && PLURAL.test(k))
    .map((k) => k.slice(base.length + 1))
    .sort();

describe('пространство contracts: паритет языков', () => {
  it('у ru и uk тот же набор ключей, что у en (формы числительных - по базовому ключу)', () => {
    expect(bases('ru')).toEqual(bases('en'));
    expect(bases('uk')).toEqual(bases('en'));
  });

  it('у каждого числительного ровно нужные формы языка', () => {
    const pluralBases = new Set(
      (['en', 'ru', 'uk'] as const).flatMap((l) =>
        Object.keys(flat[l])
          .filter((k) => PLURAL.test(k))
          .map(baseOf),
      ),
    );

    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const base of pluralBases) {
        expect(formsOf(lang, base), `${lang}: ${base}`).toEqual([...FORMS[lang]].sort());
      }
    }
  });

  it('подстановки {{…}} у каждого ключа те же, что у en (числительные - по базовому ключу)', () => {
    const namesOf = (value: unknown) =>
      [...String(value).matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]!);
    const namesByBase = (lang: keyof typeof flat, base: string) =>
      Object.keys(flat[lang])
        .filter((k) => baseOf(k) === base)
        .flatMap((k) => namesOf(flat[lang][k]));
    let seen = 0;

    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const [key, value] of Object.entries(flat[lang])) {
        const want = [...new Set(namesByBase('en', baseOf(key)))].sort();

        expect([...new Set(namesOf(value))].sort(), `${lang}: ${key}`).toEqual(want);
        seen += want.length;
      }
    }

    // контроль: разбор подстановки находит
    expect(seen).toBeGreaterThan(100);
  });

  it('нет пустых значений', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const [key, value] of Object.entries(flat[lang])) {
        expect(typeof value, `${lang}: ${key}`).toBe('string');
        expect((value as string).trim(), `${lang}: ${key}`).not.toBe('');
      }
    }
  });
});

/**
 * Ключи `ContractsMarkdownLabels`, развёрнутые в точки (`forms` - по формам), берутся из эталона
 * src/export/contracts/labels.fixture.ts, а не из проверяемых локалей.
 */
const EXPORT_LABEL_KEYS: readonly string[] = Object.entries(RU_LABELS).flatMap(([key, value]) =>
  typeof value === 'string' ? [key] : Object.keys(value).map((sub) => `${key}.${sub}`),
);

describe('пространство contracts: подписи экспорта (CT-08, 66 ключей ContractsMarkdownLabels)', () => {
  it('66 ключей без повторов', () => {
    expect(new Set(EXPORT_LABEL_KEYS).size).toBe(66);
  });

  it('каждый ключ ContractsMarkdownLabels есть под export.* в трёх языках', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      for (const key of EXPORT_LABEL_KEYS) {
        expect(typeof flat[lang][`export.${key}`], `${lang}: export.${key}`).toBe('string');
      }

      const extra = Object.keys(flat[lang]).filter(
        (k) => k.startsWith('export.') && !EXPORT_LABEL_KEYS.includes(k.slice(7)),
      );

      expect(extra, `${lang}: лишние ключи export.*`).toEqual([]);
    }
  });

  it('contracts.exportBlocked есть в трёх языках с {{schema}} и {{path}}', () => {
    for (const lang of ['en', 'ru', 'uk'] as const) {
      expect(flat[lang]['exportBlocked'], lang).toMatch(/\{\{schema\}\}.*\{\{path\}\}/);
    }
  });
});
