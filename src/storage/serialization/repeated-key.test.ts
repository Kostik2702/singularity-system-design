import { describe, expect, it } from 'vitest';
import { emptySchema } from '@/model';
import {
  parseContractsFile,
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from './index';

const BOM = String.fromCharCode(0xfeff);
const DEPTH = 20_000;
const WIDTH = 100_000;

const CONTRACT = '{"id":"c_1","form":"http","title":"t"}';
const VALID = `{"formatVersion":1,"schemaId":"sch_1","edges":{"e_1":[${CONTRACT}]}}`;

/** `VALID` with `pairs` before the other keys of the file. */
function withTop(pairs: string): string {
  return VALID.replace('{"formatVersion"', `{${pairs},"formatVersion"`);
}

/** `VALID` with `pairs` before the other keys of the contract. */
function withContract(pairs: string): string {
  return VALID.replace('{"id"', `{${pairs},"id"`);
}

function hasRepeat(text: string): boolean | undefined {
  const result = parseContractsFile(text);

  if (!result.ok) {
    throw new Error(`refused: ${JSON.stringify(result.errors)}`);
  }

  return result.hasRepeatedKey;
}

describe('a contracts file that says a key twice', () => {
  it.each([
    ['an edge twice', VALID.replace('"e_1":', '"e_1":[{"id":"lost"}],"e_1":')],
    ['`edges` twice', withTop('"edges":{"e_1":[{"id":"lost"}]}')],
    ['a field of a contract twice', withContract('"title":"lost"')],
    ['`schemaId` twice', withTop('"schemaId":"sch_z"')],
    ['version 2, then 1', withTop('"formatVersion":2')],
    ['an unknown field twice', withTop('"x-a":1,"x-a":2')],
    ['a key through an escape', withTop('"\\u0065dges":{}')],
    ['the same value twice', withContract('"title":"t"')],
    ['a loss a longer number makes up for', withContract('"x-d":1,"x-d":1,"x-n":1e11')],
    ['as many number marks as lost keys', withContract('"x-d":1,"x-d":2,"x-n":1e400')],
    ['an object in a list', withTop('"x-l":[{"k":{"a":1,"b":2,"c":3},"k":1}]')],
    ['an empty key', withTop('"":1,"":2')],
    ['`constructor`', withTop('"constructor":1,"constructor":2')],
    ['BOM and CRLF', `${BOM}${withContract('"title":"lost"').replaceAll(',', ',\r\n')}`],
  ])('%s: told', (_name, text) => {
    expect(hasRepeat(text)).toBe(true);
  });
});

describe('a contracts file with no key twice', () => {
  it.each([
    ['numbers written otherwise', withTop('"x-a":1.0,"x-b":1e3,"x-c":1E+3')],
    ['numbers kept as marks', withTop('"x-a":-0,"x-b":1e400,"x-c":12345678901234567890')],
    ['escapes', withContract('"x-t":"\\u0041 \\/ \\ud83d\\ude00"')],
    ['BOM and CRLF', `${BOM}${VALID.replaceAll(',', ',\r\n')}`],
    ['four spaces', JSON.stringify(JSON.parse(VALID), null, 4)],
    ['tabs', JSON.stringify(JSON.parse(VALID), null, '\t')],
    ['one key in different objects', withTop('"x-l":[{"id":1},{"id":2,"x":{"id":3}}]')],
    ['keys that differ in case', withTop('"x-a":1,"X-A":2')],
    ['composed and decomposed', withTop('"\\u00e9":1,"e\\u0301":2')],
    ['a repeat inside a string', withContract('"example":"{\\"a\\":1,\\"a\\":2}"')],
    ['punctuation in a string', withContract('"x-t":"\\":{,\\\\","x:\\"y":1')],
    ['names of the prototype, once', withTop('"constructor":1,"toString":2,"":3')],
    ['empty containers', withTop('"x-o":{},"x-l":[]')],
  ])('%s: the answer has no such key', (_name, text) => {
    const result = parseContractsFile(text);

    expect(result.ok && 'hasRepeatedKey' in result).toBe(false);
    expect(result.ok).toBe(true);
  });
});

function deepOf(innermost: string): string {
  return `${'{"a":'.repeat(DEPTH)}{${innermost}}${'}'.repeat(DEPTH)}`;
}

const KEYS = Array.from({ length: WIDTH }, (_, i) => `"k${i}":${i}`).join(',');
const ITEMS = Array.from({ length: WIDTH }, () => '{"k":1}').join(',');

describe('a deep and a wide contracts file', () => {
  it.each([
    ['nesting of 20 000', deepOf('"k":1'), deepOf('"k":1,"k":2')],
    ['an object of 100 000 keys', `{${KEYS}}`, `{${KEYS},"k99999":0}`],
    ['a list of 100 000 objects', `[${ITEMS}]`, `[${ITEMS},{"k":1,"k":2}]`],
  ])('%s: read, and the repeat at the far end is found', (_name, clean, repeated) => {
    expect(hasRepeat(withTop(`"x-f":${clean}`))).toBeUndefined();
    expect(hasRepeat(withTop(`"x-f":${repeated}`))).toBe(true);
  });
});

describe('the other files of a project', () => {
  const schema = serializeSchema(emptySchema({ id: 'sch_1', name: 'A', kind: 'component' }));
  const day = '2026-12-18T10:20:30.000Z';
  const project = serializeProject({
    formatVersion: 1,
    id: 'p',
    name: 'P',
    createdAt: day,
    updatedAt: day,
    schemas: [],
  });

  it('project.json is read as before, with no word of the repeat', () => {
    const result = parseProjectFile(project.replace('{', '{"name":"lost",'));

    expect(result).toMatchObject({ ok: true });
    expect(result).not.toHaveProperty('hasRepeatedKey');
  });

  it('a schema file tells that a key is written twice', () => {
    const result = parseSchemaFile(schema.replace('{', '{"name":"lost",'));

    expect(result).toMatchObject({ ok: true, hasRepeatedKey: true });
  });

  it.each([
    ['as the app writes it', schema],
    [
      'one key in two objects and a repeat inside a string',
      schema.replace('{', '{"x-a":{"name":1.0},"x-b":"{\\"a\\":1,\\"a\\":2}",'),
    ],
  ])('a schema file %s has no repeat', (_name, text) => {
    const result = parseSchemaFile(text);

    expect(result).toMatchObject({ ok: true });
    expect(result).not.toHaveProperty('hasRepeatedKey');
  });
});
