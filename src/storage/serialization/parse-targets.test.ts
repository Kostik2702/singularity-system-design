import { describe, expect, it, vi } from 'vitest';

// Simulates a future where schema files moved to version 2 while project.json stayed at 1.
// The real constants are not changed; only this file sees the substituted values.
// A call without an explicit target is treated as "the schema target", i.e. 2.
const targets: Array<number | undefined> = [];
vi.mock('../migrations', async (importOriginal) => {
  const original = await importOriginal<typeof import('../migrations')>();
  return {
    ...original,
    SCHEMA_FORMAT_VERSION: 2,
    CURRENT_FORMAT_VERSION: 2,
    migrateToCurrent: (...args: Parameters<typeof original.migrateToCurrent>) => {
      targets.push(args[3]);
      return original.migrateToCurrent(args[0], args[1], args[2], args[3] ?? 2);
    },
  };
});

const { parseProjectFile, parseSchemaFile } = await import('./index');

const projectText = JSON.stringify({
  formatVersion: 1,
  id: 'p1',
  name: 'P',
  createdAt: 'c',
  updatedAt: 'u',
  schemas: [{ id: 's1', file: 'a.json', name: 'A' }],
});

describe('independent target versions', () => {
  it('a version 1 project.json opens without a step while the schema target is 2', () => {
    targets.length = 0;
    expect(parseProjectFile(projectText, {}).ok).toBe(true);
    expect(targets).toEqual([1]);
  });

  it('a version 1 schema file needs a step when the schema target is 2', () => {
    targets.length = 0;
    const result = parseSchemaFile('{"formatVersion":1}', {});
    expect(targets).toEqual([2]);
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'invalid_shape' }] });
  });
});
