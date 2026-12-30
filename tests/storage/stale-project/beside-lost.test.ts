// @vitest-environment node
// What a write of the contracts does in the storage when the schema is gone from the project: with no edits of the
// window's own and with the former bytes put back in the middle of it. Files are read past the application.
import { describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { saveContracts } from '@/storage/projects';
import {
  SCHEMA_X,
  SCHEMA_Z,
  at,
  contractsOf,
  memoryWorld,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { Window, World } from './support';
import { dropSchemaXEntry } from './edits';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const NEWER = toJsonText({ ...contractsOf(SCHEMA_X.id), formatVersion: 99 });
const UNTOUCHED: ContractsBase = { kind: 'unsure', isUntouched: true };

async function setup() {
  const world = await memoryWorld();
  const one = await world.open();

  return { world, one };
}

async function copies(world: World) {
  return Promise.all(
    (await world.names())
      .filter((name) => name.endsWith('.bak.json'))
      .map((name) => world.get(`schemas/${name}`)),
  );
}

function writes(one: Window, world: World) {
  return one.storage.log
    .filter((call) => /^(write|remove)/.test(call.op))
    .map((call) => call.path.slice(world.dir.length + 1));
}

async function pathIn(world: World) {
  return (JSON.parse(await world.get(CONTRACTS_PATH_X)) as { edges: { e_1: { path: string }[] } })
    .edges.e_1[0]!.path;
}

describe('G-26 the entry and x.json are gone', () => {
  it('the contracts of X lie there: they are written alone, and the answer says so', async () => {
    const { world, one } = await setup();

    await dropSchemaXEntry(world);
    await world.remove(SCHEMA_X.file);
    const before = await world.snap();
    const project = one.project;
    const result = await one.contracts(SCHEMA_X.id, '/edit');

    expect(result).toMatchObject({ ok: true, isLost: true, value: { aside: null } });
    expect(result).not.toHaveProperty('restored');
    expect(one.project).toEqual(project);
    expect(writes(one, world)).toEqual([CONTRACTS_PATH_X]);
    expect(await pathIn(world)).toBe('/edit');
    expect(without(await world.snap(), CONTRACTS_PATH_X)).toEqual(
      without(before, CONTRACTS_PATH_X),
    );
  });

  interface LostPathCase {
    there: string | null;
    code: string;
    isLost: true | undefined;
  }

  it.each<[string, LostPathCase]>([
    ['nothing', { there: null, code: 'schema_not_found', isLost: true }],
    [
      'the contracts of Z',
      { there: toJsonText(contractsOf(SCHEMA_Z.id)), code: 'schema_not_found', isLost: true },
    ],
    [
      'contracts of a gone schema',
      { there: toJsonText(contractsOf('sch_gone')), code: 'schema_not_found', isLost: true },
    ],
    ['not JSON', { there: '<<<<<<< HEAD', code: 'schema_not_found', isLost: true }],
    [
      'the contracts of X of a newer version',
      { there: NEWER, code: 'newer_version', isLost: undefined },
    ],
  ])('%s lies there: refused, the disk is as it was', async (_label, { there, code, isLost }) => {
    const { world, one } = await setup();

    await dropSchemaXEntry(world);
    await world.remove(SCHEMA_X.file);

    if (there === null) {
      await world.remove(CONTRACTS_PATH_X);
    } else {
      await world.put(CONTRACTS_PATH_X, there);
    }

    const before = await world.snap();
    const result = await one.contracts(SCHEMA_X.id, '/edit');

    expect(result).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
    expect((result as { error: { isSchemaLost?: true } }).error.isSchemaLost).toBe(isLost);
    expect(await world.snap()).toEqual(before);
  });

  it('the file cannot be read: refused as `io`, nothing is written', async () => {
    const { world, one } = await setup();

    await dropSchemaXEntry(world);
    await world.remove(SCHEMA_X.file);
    one.storage.break('readBytes', CONTRACTS_PATH_X);
    one.storage.break('readText', CONTRACTS_PATH_X);
    const before = await world.snap();

    expect(await one.contracts(SCHEMA_X.id, '/edit')).toMatchObject({
      ok: false,
      error: { code: 'io' },
    });
    expect(await world.snap()).toEqual(before);
  });

  it('"Start over" has no such exception', async () => {
    const { world, one } = await setup();

    await dropSchemaXEntry(world);
    await world.remove(SCHEMA_X.file);
    const before = await world.snap();

    expect(await one.startOver(SCHEMA_X.id)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
    expect(await world.snap()).toEqual(before);
  });
});

describe('G-29 the entry is gone and x.json does not say whose it is', () => {
  it.each([
    ['contracts', (one: Window) => one.contracts(SCHEMA_X.id, '/edit')],
    ['start over', (one: Window) => one.startOver(SCHEMA_X.id)],
  ] as const)('%s: refused as a schema that is gone, no entry comes back to it', async (_, act) => {
    for (const junk of ['<<<<<<< HEAD', '', '{"id":7}', toJsonText(schemaOf('sch_\uFFFD', 'x'))]) {
      const { world, one } = await setup();

      await dropSchemaXEntry(world);
      await world.put(SCHEMA_X.file, junk);
      const before = await world.snap();

      expect(await act(one)).toMatchObject({
        ok: false,
        error: { code: 'schema_not_found', isSchemaLost: true },
        isWritten: false,
      });
      expect(await world.snap()).toEqual(before);
    }
  });
});

describe('G-28 the window has no edits of the contracts (`untouched`)', () => {
  const same = contractsOf(SCHEMA_X.id);

  it('an equal file, the entry is there: not a write', async () => {
    const { world, one } = await setup();

    await world.put(CONTRACTS_PATH_X, JSON.stringify(same));
    const before = await world.snap();
    const result = await saveContracts(
      { adapter: one.storage, project: one.project },
      { schemaId: SCHEMA_X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(result).toMatchObject({ ok: true, value: { aside: null } });
    expect(result).not.toHaveProperty('isLost');
    expect(writes(one, world)).toEqual([]);
    expect(await world.snap()).toEqual(before);
  });

  it('an equal file, X is gone with x.json: not a write, and the answer says that X is gone', async () => {
    const { world, one } = await setup();

    await dropSchemaXEntry(world);
    await world.remove(SCHEMA_X.file);
    const result = await saveContracts(
      { adapter: one.storage, project: one.project },
      { schemaId: SCHEMA_X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(result).toMatchObject({ ok: true, isLost: true });
    expect(writes(one, world)).toEqual([]);
  });

  it('an equal file, only the entry is gone: the entry comes back', async () => {
    const { world, one } = await setup();

    await dropSchemaXEntry(world);
    const result = await saveContracts(
      { adapter: one.storage, project: one.project },
      { schemaId: SCHEMA_X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(result).toMatchObject({ ok: true, restored: [SCHEMA_X.id], value: { aside: null } });
    expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await copies(world)).toEqual([]);
  });

  it.each<[string, ContractsBase, string[]]>([
    ['untouched', UNTOUCHED, ['/theirs']],
    ['edited here', { kind: 'unsure' }, []],
  ])('a file of X that says otherwise, %s: %j', async (_, base, kept) => {
    const { world, one } = await setup();
    const theirs = toJsonText(contractsOf(SCHEMA_X.id, '/theirs'));

    await world.put(CONTRACTS_PATH_X, theirs);
    const result = await saveContracts(
      { adapter: one.storage, project: one.project },
      { schemaId: SCHEMA_X.id, doc: same, base },
      at,
    );

    expect(result.ok).toBe(true);
    expect(JSON.parse(await world.get(CONTRACTS_PATH_X))).toEqual(same);
    expect(await copies(world)).toEqual(
      kept.map((path) => toJsonText(contractsOf(SCHEMA_X.id, path))),
    );
  });

  it.each<[string, string, string]>([
    ['of the live Z', toJsonText(contractsOf(SCHEMA_Z.id)), 'schema_mismatch'],
    ['of X of a newer version', NEWER, 'newer_version'],
  ])('a file %s: refused, whole', async (_, there, code) => {
    const { world, one } = await setup();

    await world.put(CONTRACTS_PATH_X, there);
    const before = await world.snap();
    const result = await saveContracts(
      { adapter: one.storage, project: one.project },
      { schemaId: SCHEMA_X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(result).toMatchObject({ ok: false, error: { code }, isWritten: false });
    expect(await world.snap()).toEqual(before);
  });
});

describe('S-44 the former file of X itself is put where the written one lay (G-42)', () => {
  const swapped = async (there: string, act: (one: Window) => Promise<unknown>) => {
    const { world, one } = await setup();

    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await dropSchemaXEntry(world);
      await world.put(CONTRACTS_PATH_X, there);
    });

    return { world, result: await act(one) };
  };

  const OLD = toJsonText(contractsOf(SCHEMA_X.id));

  it('the former contracts: written again, the entry is back, no copies', async () => {
    const { world, result } = await swapped(OLD, (one) => one.contracts(SCHEMA_X.id, '/edit'));

    expect(result).toMatchObject({ ok: true, restored: [SCHEMA_X.id] });
    expect(await pathIn(world)).toBe('/edit');
    expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await copies(world)).toEqual([]);
  });

  it('a newer version: refused, whole, no entry', async () => {
    const { world, result } = await swapped(NEWER, (one) => one.contracts(SCHEMA_X.id, '/edit'));

    expect(result).toMatchObject({ ok: false, error: { code: 'newer_version' }, isWritten: false });
    expect(await world.get(CONTRACTS_PATH_X)).toBe(NEWER);
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
  });

  it('"Start over": the empty file lies there in the end, one copy of the same bytes', async () => {
    const { world, result } = await swapped(OLD, (one) => one.startOver(SCHEMA_X.id));

    expect(result).toMatchObject({ ok: true });
    expect(JSON.parse(await world.get(CONTRACTS_PATH_X))).toMatchObject({
      schemaId: SCHEMA_X.id,
      edges: {},
    });
    expect(await copies(world)).toEqual([OLD]);
  });
});

it.each<[string, string]>([
  ['the same bytes', '{oops'],
  ['other bytes', '{oops, again'],
])('S-46 the repeat finds %s that the first pass copied (G-44)', async (_label, back) => {
  const { world, one } = await setup();

  await world.put(CONTRACTS_PATH_X, '{oops');

  one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
    await dropSchemaXEntry(world);
    await world.put(CONTRACTS_PATH_X, back);
  });

  const result = await one.contracts(SCHEMA_X.id, '/edit', { kind: 'absent' });
  const all = await copies(world);

  expect(all.sort()).toEqual([...new Set(['{oops', back])].sort());
  expect(result).toMatchObject({ ok: true });
  const { aside } = (result as { value: { aside: string } }).value;

  expect(await world.inner.readText(aside)).toBe('{oops');
  expect(await pathIn(world)).toBe('/edit');
});
