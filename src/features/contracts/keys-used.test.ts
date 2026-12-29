import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../i18n/locales/contracts/en.json';
import ru from '../../i18n/locales/contracts/ru.json';
import uk from '../../i18n/locales/contracts/uk.json';

function flatten(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v !== null && typeof v === 'object' ? flatten(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

const has = (keys: Set<string>, key: string) =>
  keys.has(key) || ['_one', '_other', '_few', '_many'].some((s) => keys.has(key + s));

const sources = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && f !== 'test-support.tsx')
  .map((f) => readFileSync(join(__dirname, f), 'utf8'));
// t('ключ'), t("ключ") и ключи, переданные пропсами частей (titleKey, deleteKey, addKey)
const used = new Set(
  sources.flatMap((text) =>
    [
      ...text.matchAll(/\bt\(\s*'([A-Za-z][\w.]*)'(?!\s*,\s*\{\s*ns:)/g),
      ...text.matchAll(/(?:titleKey|deleteKey|addKey)="([\w.]+)"/g),
    ].map((m) => m[1]!),
  ),
);

describe('ключи, которые вид контрактов читает литералом, есть во всех языках', () => {
  it('найдено заметное число ключей (контроль, что поиск не пуст)', () => {
    expect(used.size).toBeGreaterThan(80);
    expect(used.has('queue.renameQuestion')).toBe(true);
  });

  for (const [lang, bundle] of [
    ['en', en],
    ['ru', ru],
    ['uk', uk],
  ] as const) {
    it(`${lang}: каждый ключ существует`, () => {
      const keys = new Set(flatten(bundle));

      expect([...used].filter((k) => !has(keys, k))).toEqual([]);
    });
  }
});
