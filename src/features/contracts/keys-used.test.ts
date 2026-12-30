import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/locales/contracts/en.json';
import ru from '@/i18n/locales/contracts/ru.json';
import uk from '@/i18n/locales/contracts/uk.json';

function flatten(source: object, prefix = ''): string[] {
  return Object.entries(source).flatMap(([key, value]) =>
    value !== null && typeof value === 'object'
      ? flatten(value, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

function has(keys: Set<string>, key: string) {
  return (
    keys.has(key) || ['_one', '_other', '_few', '_many'].some((suffix) => keys.has(key + suffix))
  );
}

const sources = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file) && file !== 'test-support.tsx')
  .map((file) => readFileSync(join(__dirname, file), 'utf8'));
// `t('key')`, `t("key")` and the keys passed through the props of parts (`titleKey`, `deleteKey`, `addKey`)
const used = new Set(
  sources.flatMap((text) =>
    [
      ...text.matchAll(/\bt\(\s*'([A-Za-z][\w.]*)'(?!\s*,\s*\{\s*ns:)/g),
      ...text.matchAll(/(?:titleKey|deleteKey|addKey)="([\w.]+)"/g),
    ].map((match) => match[1]!),
  ),
);

describe('the keys the contracts view reads as literals exist in all languages', () => {
  it('a noticeable number of keys is found (control that the search is not empty)', () => {
    expect(used.size).toBeGreaterThan(80);
    expect(used.has('queue.renameQuestion')).toBe(true);
  });

  for (const [language, bundle] of [
    ['en', en],
    ['ru', ru],
    ['uk', uk],
  ] as const) {
    it(`${language}: every key exists`, () => {
      const keys = new Set(flatten(bundle));

      expect([...used].filter((key) => !has(keys, key))).toEqual([]);
    });
  }
});
