import { describe, expect, it } from 'vitest';
import type { MigrationTable } from '../migrations';
import { parseContractsFile } from './index';

const BOM = String.fromCharCode(0xfeff);
const VALID = '{"formatVersion":1,"schemaId":"sch_1","edges":{"e_1":[{"id":"c_1","form":"http"}]}}';

const errorsOf = (text: string, migrations?: MigrationTable) => {
  const result = parseContractsFile(text, migrations);
  if (result.ok) throw new Error('expected a failure');
  return result.errors;
};

describe('parseContractsFile', () => {
  it('reads the envelope and leaves the contracts as they are', () => {
    const result = parseContractsFile(VALID);
    expect(result).toEqual({
      ok: true,
      data: { formatVersion: 1, schemaId: 'sch_1', edges: { e_1: [{ id: 'c_1', form: 'http' }] } },
      warnings: [],
    });
  });

  it('keeps unknown top-level keys and contracts the forms would refuse (FR-95)', () => {
    const text =
      '{"formatVersion":1,"schemaId":"s","edges":{"e":[{"form":"http"},7,null]},"future":{"a":1}}';
    const result = parseContractsFile(text);
    expect(result.ok && result.data).toEqual(JSON.parse(text));
  });

  it('drops one leading BOM and reads an empty file', () => {
    expect(parseContractsFile(`${BOM}${VALID}`).ok).toBe(true);
    expect(parseContractsFile('{"formatVersion":1,"schemaId":"s","edges":{}}').ok).toBe(true);
    expect(errorsOf(`${BOM}${BOM}${VALID}`)[0]!.code).toBe('invalid_json');
  });

  it.each([
    ['not JSON', '{не json', 'invalid_json'],
    ['empty text', '', 'invalid_json'],
    ['an array', '[]', 'invalid_shape'],
    ['no version', '{"schemaId":"s","edges":{}}', 'missing_version'],
    ['a fractional version', '{"formatVersion":1.5,"schemaId":"s","edges":{}}', 'invalid_shape'],
    ['a string version', '{"formatVersion":"1","schemaId":"s","edges":{}}', 'invalid_shape'],
    ['version 0 and no step', '{"formatVersion":0,"schemaId":"s","edges":{}}', 'invalid_shape'],
    ['no schema id', '{"formatVersion":1,"edges":{}}', 'invalid_shape'],
    ['an empty schema id', '{"formatVersion":1,"schemaId":"","edges":{}}', 'invalid_shape'],
    ['no edges', '{"formatVersion":1,"schemaId":"s"}', 'invalid_shape'],
    ['edges as a list', '{"formatVersion":1,"schemaId":"s","edges":[]}', 'invalid_shape'],
    [
      'contracts as an object',
      '{"formatVersion":1,"schemaId":"s","edges":{"e":{}}}',
      'invalid_shape',
    ],
  ])('%s is refused with %s', (_name, text, code) => {
    expect(errorsOf(text)[0]!.code).toBe(code);
  });

  it('a schema file or a project.json in the place of the file is not a contracts file', () => {
    const schema =
      '{"formatVersion":1,"id":"sch_1","kind":"architecture","name":"A","nodes":[],"edges":[]}';
    const project = '{"formatVersion":1,"id":"prj_1","name":"P","schemas":[]}';
    expect(errorsOf(schema)[0]!.code).toBe('invalid_shape');
    expect(errorsOf(project)[0]!.code).toBe('invalid_shape');
  });

  it('refuses the reserved key __proto__ wherever it is, with its path', () => {
    const inEdges = '{"formatVersion":1,"schemaId":"s","edges":{"__proto__":[]}}';
    const inContract =
      '{"formatVersion":1,"schemaId":"s","edges":{"e":[{"id":"c","__proto__":{}}]}}';
    const inRoot = '{"formatVersion":1,"schemaId":"s","edges":{},"__proto__":{"x":1}}';
    for (const text of [inEdges, inContract, inRoot]) {
      const found = errorsOf(text);
      expect(found.some((e) => e.code === 'reserved_key')).toBe(true);
    }
    expect(errorsOf(inContract).find((e) => e.code === 'reserved_key')!.path).toContain(
      '__proto__',
    );
  });

  it('a newer version is newer_version, not corrupt, and runs no migration', () => {
    const ran: number[] = [];
    const table: MigrationTable = { 1: (raw) => (ran.push(1), raw) };
    const found = errorsOf('{"formatVersion":2,"schemaId":"s","edges":{}}', table);
    expect(found).toHaveLength(1);
    expect(found[0]!.code).toBe('newer_version');
    expect(ran).toEqual([]);
  });

  it('runs the migration table it is given up to version 1', () => {
    const table: MigrationTable = { 0: (raw) => ({ ...raw, edges: {} }) };
    const result = parseContractsFile('{"formatVersion":0,"schemaId":"s"}', table);
    expect(result.ok && result.data).toEqual({ formatVersion: 1, schemaId: 's', edges: {} });
  });

  describe('the line of invalid JSON is computed by the app', () => {
    const lineOf = (text: string) => {
      const [error] = errorsOf(text);
      expect(error!.code).toBe('invalid_json');
      return error!.line;
    };

    it('first line', () => expect(lineOf('{"a": }')).toBe(1));
    it('a later line', () => expect(lineOf('{\n  "a": 1,\n  "b": }\n')).toBe(3));
    it('CRLF is one line break', () => expect(lineOf('{\r\n  "a": 1,\r\n  "b": }\r\n')).toBe(3));
    it('a trailing comma is on its own line', () => expect(lineOf('{\n"a": 1,\n}')).toBe(3));
    it('a cut at the end of the file is the last line', () => {
      expect(lineOf('{\n  "a": 1,\n  "b": ')).toBe(3);
      expect(lineOf('{\n"a": [1,\n')).toBe(3);
    });
    it('empty text is line 1', () => expect(lineOf('')).toBe(1));
    it('a bad token inside a string and after the root', () => {
      expect(lineOf('{"a":\n"x\ny"}')).toBe(2);
      expect(lineOf('{"formatVersion":1}\n\nx')).toBe(3);
      expect(lineOf('{"a":"\\q"}')).toBe(1);
    });
    it('a BOM does not shift the line', () => expect(lineOf(`${BOM}{\n}}`)).toBe(2));
    it('does not depend on the engine message', () => {
      const [error] = errorsOf('{\n"a": nul}');
      expect(error!.line).toBe(2);
    });
  });
});
