// @vitest-environment node
// Guards the key order of an entry of `schemas` in project.json: id, file, name, then every other key by UTF-16 code
// units. These are bytes of files already written; updatedAt is not the fourth key.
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
