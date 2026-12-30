import { describe, expect, it } from 'vitest';
import type { MigrationTable } from '@/common/types/storage/serialization/migrations';
import {
  CONTRACTS_FORMAT_VERSION,
  CONTRACTS_MIGRATIONS,
  PROJECT_FORMAT_VERSION,
  PROJECT_MIGRATIONS,
  SCHEMA_FORMAT_VERSION,
  SCHEMA_MIGRATIONS,
  migrateToCurrent,
} from './index';

describe('migrateToCurrent', () => {
  it('the real tables are empty while there is one format version', () => {
    expect(SCHEMA_FORMAT_VERSION).toBe(1);
    expect(PROJECT_FORMAT_VERSION).toBe(1);
    expect(Object.keys(SCHEMA_MIGRATIONS)).toEqual([]);
    expect(Object.keys(PROJECT_MIGRATIONS)).toEqual([]);
  });

  it('the contracts file has a version and an empty table of its own', () => {
    expect(CONTRACTS_FORMAT_VERSION).toBe(1);
    expect(Object.keys(CONTRACTS_MIGRATIONS)).toEqual([]);
    expect(CONTRACTS_MIGRATIONS).not.toBe(SCHEMA_MIGRATIONS);
    expect(
      migrateToCurrent({ formatVersion: 2 }, 2, {
        table: CONTRACTS_MIGRATIONS,
        target: CONTRACTS_FORMAT_VERSION,
      }),
    ).toMatchObject({
      ok: false,
      code: 'newer_version',
    });
  });

  it('the current version passes through unchanged and needs no step', () => {
    const raw = { formatVersion: 1, a: 1 };

    expect(migrateToCurrent(raw, 1, { table: {}, target: SCHEMA_FORMAT_VERSION })).toEqual({
      ok: true,
      data: raw,
    });
  });

  it('applies an artificial step 0 -> 1 and stamps the version', () => {
    const table: MigrationTable = { 0: (raw) => ({ ...raw, added: true, formatVersion: 'junk' }) };

    expect(
      migrateToCurrent({ formatVersion: 0 }, 0, { table, target: SCHEMA_FORMAT_VERSION }),
    ).toEqual({
      ok: true,
      data: { formatVersion: 1, added: true },
    });
  });

  it('runs a chain in order up to the target', () => {
    const calls: number[] = [];
    const table: MigrationTable = {
      0: (raw) => {
        calls.push(0);

        return { ...raw, trail: 'a' };
      },
      1: (raw) => {
        calls.push(1);

        return { ...raw, trail: `${String(raw.trail)}b` };
      },
      2: (raw) => {
        calls.push(2);

        return { ...raw, trail: `${String(raw.trail)}c` };
      },
    };

    expect(migrateToCurrent({ formatVersion: 0 }, 0, { table, target: 3 })).toEqual({
      ok: true,
      data: { formatVersion: 3, trail: 'abc' },
    });
    expect(calls).toEqual([0, 1, 2]);
  });

  it('does not change the input object, even if a step mutates its argument', () => {
    const raw = { formatVersion: 0, name: 'x' };
    const table: MigrationTable = {
      0: (file) => {
        file.name = 'changed';

        return file;
      },
    };

    migrateToCurrent(raw, 0, { table, target: SCHEMA_FORMAT_VERSION });
    expect(raw).toEqual({ formatVersion: 0, name: 'x' });
  });

  it('a missing step is an error', () => {
    const result = migrateToCurrent({ formatVersion: 0 }, 0, {
      table: {},
      target: SCHEMA_FORMAT_VERSION,
    });

    expect(result).toMatchObject({ ok: false, code: 'missing_step' });
    expect(migrateToCurrent({}, 1, { table: { 1: (file) => file }, target: 3 })).toMatchObject({
      ok: false,
      code: 'missing_step',
    });
  });

  it('a step is looked up as an own key only', () => {
    const table = Object.create({
      0: (response: Record<string, unknown>) => response,
    }) as MigrationTable;

    expect(migrateToCurrent({}, 0, { table, target: SCHEMA_FORMAT_VERSION })).toMatchObject({
      ok: false,
      code: 'missing_step',
    });
  });

  it('a version above the target is newer_version and no step runs', () => {
    let isCalled = false;
    const table: MigrationTable = {
      1: (file) => {
        isCalled = true;

        return file;
      },
    };

    expect(migrateToCurrent({}, 2, { table, target: SCHEMA_FORMAT_VERSION })).toMatchObject({
      ok: false,
      code: 'newer_version',
    });
    expect(isCalled).toBe(false);
  });
});

describe('migrateToCurrent step isolation', () => {
  it('a step that mutates a nested object does not change the caller input', () => {
    const raw = { formatVersion: 0, nested: { list: [1], deep: { a: 1 } }, unknown: 'kept' };
    const table: MigrationTable = {
      0: (file) => {
        const nested = file.nested as { list: number[]; deep: Record<'a', number> };

        nested.list.push(2);
        nested.deep.a = 2;

        return file;
      },
    };
    const result = migrateToCurrent(raw, 0, { table, target: SCHEMA_FORMAT_VERSION });

    expect(raw).toEqual({
      formatVersion: 0,
      nested: { list: [1], deep: { a: 1 } },
      unknown: 'kept',
    });
    expect(result).toEqual({
      ok: true,
      data: { formatVersion: 1, nested: { list: [1, 2], deep: { a: 2 } }, unknown: 'kept' },
    });
  });
});
