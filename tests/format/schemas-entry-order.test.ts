// @vitest-environment node
// SSD-250 (SSD-247 F1): охрана порядка записи элемента массива `schemas` в project.json.
// Порядок байтов закреплён литералом: id, file, name, затем ВСЕ прочие ключи (и updatedAt среди них) по
// кодовым единицам UTF-16. Это байты уже записанных файлов; порядок не выводится из
// PROJECT_SCHEMA_ENTRY_KEYS (там updatedAt четвёртый) — такая замена должна краснеть здесь.
import { describe, expect, it } from 'vitest';
import { serializeProject } from '@/storage/serialization';

function wrap(entry: object) {
  return serializeProject({
    formatVersion: 1,
    id: 'p',
    name: 'P',
    createdAt: 'c',
    updatedAt: 'u',
    schemas: [entry],
  } as never);
}

function entryText(lines: string[]) {
  return [
    '{',
    '  "formatVersion": 1,',
    '  "id": "p",',
    '  "name": "P",',
    '  "createdAt": "c",',
    '  "updatedAt": "u",',
    '  "schemas": [',
    '    {',
    ...lines.map((line) => `      ${line}`),
    '    }',
    '  ]',
    '}',
    '',
  ].join('\n');
}

describe('порядок ключей элемента schemas в project.json', () => {
  it('updatedAt пишется среди незнакомых ключей по кодовым единицам, а не четвёртым', () => {
    const text = wrap({ zz: 3, updatedAt: 't', alpha: 1, name: 'n', file: 'f', id: 'i', Upd: 2 });

    expect(text).toBe(
      entryText([
        '"id": "i",',
        '"file": "f",',
        '"name": "n",',
        '"Upd": 2,',
        '"alpha": 1,',
        '"updatedAt": "t",',
        '"zz": 3',
      ]),
    );
  });

  it('порядок входа не влияет: обратный порядок ключей даёт те же байты', () => {
    const first = wrap({ id: 'i', file: 'f', name: 'n', updatedAt: 't', alpha: 1 });
    const second = wrap({ alpha: 1, updatedAt: 't', name: 'n', file: 'f', id: 'i' });

    expect(second).toBe(first);
    expect(first).toBe(
      entryText(['"id": "i",', '"file": "f",', '"name": "n",', '"alpha": 1,', '"updatedAt": "t"']),
    );
  });

  it('без незнакомых ключей updatedAt остаётся последним', () => {
    const text = wrap({ updatedAt: 't', name: 'n', file: 'f', id: 'i' });

    expect(text).toBe(
      entryText(['"id": "i",', '"file": "f",', '"name": "n",', '"updatedAt": "t"']),
    );
  });
});
