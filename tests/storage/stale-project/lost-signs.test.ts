// @vitest-environment node
// What the storage says of a schema that is gone from project.json: `isLost`, `isSchemaLost`, and `restored`, compared
// with project.json before and after.
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_D,
  SCHEMA_X,
  SCHEMA_Z,
  memoryWorld,
  namesake,
  ok,
  schemaOf,
  toJsonText,
} from './support';
import type { Window, World } from './support';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';

function drop(world: World, ...ids: string[]) {
  return world.edit((all) => all.filter((entry) => !ids.includes(entry.id)));
}

async function removed(world: World) {
  return ok(await (await world.open()).drop(SCHEMA_X.id));
}

function takenByY(world: World) {
  return namesake(world);
}

async function third(world: World) {
  await removed(world);
  await world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_third', 'third')));
}

interface Said {
  ok: boolean;
  value?: unknown;
  isLost?: unknown;
  restored?: unknown;
  isWritten?: unknown;
  error?: { code: string; isSchemaLost?: unknown; isSchemaWritten?: unknown; schemaId?: string };
}

function save(one: Window) {
  return one.save(SCHEMA_X.id, 'edit') as Promise<Said>;
}

function contracts(one: Window) {
  return one.contracts(SCHEMA_X.id, '/edit') as Promise<Said>;
}

function startOver(one: Window) {
  return one.startOver(SCHEMA_X.id) as Promise<Said>;
}

const OK = 'saved';

describe('a lost X is named, in a success and in a refusal', () => {
  interface LostNamedCase {
    arrange: (world: World, one: Window) => unknown;
    act: (one: Window) => Promise<Said>;
    code: string;
    more: { isSchemaWritten?: boolean };
  }

  type Row = [string, LostNamedCase];
  const rows: Row[] = [
    ['X removed: saved', { arrange: removed, act: save, code: OK, more: {} }],
    ['a namesake: saved', { arrange: takenByY, act: save, code: OK, more: {} }],
    [
      'X removed, x.json cannot be written',
      {
        arrange: async (world, one) => {
          await removed(world);
          one.storage.break('writeText', SCHEMA_X.file);
        },
        act: save,
        code: 'io',
        more: { isSchemaWritten: false },
      },
    ],
    [
      'a namesake, x-2.json is written, project.json cannot be',
      {
        arrange: async (world, one) => {
          await takenByY(world);
          one.storage.break('writeText', 'project.json');
        },
        act: save,
        code: 'io',
        more: { isSchemaWritten: true },
      },
    ],
    [
      'X removed: contracts',
      { arrange: removed, act: contracts, code: 'schema_not_found', more: {} },
    ],
    [
      'X removed: started over',
      { arrange: removed, act: startOver, code: 'schema_not_found', more: {} },
    ],
    [
      'a namesake: contracts',
      { arrange: takenByY, act: contracts, code: 'contracts_path_conflict', more: {} },
    ],
    [
      'a namesake: started over',
      { arrange: takenByY, act: startOver, code: 'contracts_path_conflict', more: {} },
    ],
    [
      'a third schema in x.json: contracts',
      { arrange: third, act: contracts, code: 'schema_mismatch', more: {} },
    ],
    [
      'a third schema in x.json: started over',
      { arrange: third, act: startOver, code: 'schema_mismatch', more: {} },
    ],
    [
      'the path is given to Y between the two reads: contracts',
      {
        arrange: (world, one) =>
          one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
            await takenByY(world);
          }),
        act: contracts,
        code: 'contracts_path_conflict',
        more: {},
      },
    ],
    [
      'the path is given to Y between the two reads: saved',
      {
        arrange: (world, one) =>
          one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
            await takenByY(world);
          }),
        act: save,
        code: OK,
        more: {},
      },
    ],
  ];

  it.each(rows)('%s', async (label, { arrange, act, code, more }) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
    const one = await world.open();

    await arrange(world, one);
    const before = await world.snap();
    const result = await act(one);

    if (code === OK) {
      expect(result).toMatchObject({ ok: true, isLost: true, restored: [SCHEMA_X.id] });
      expect(await world.fileOf(SCHEMA_X.id)).toBeDefined();
    } else {
      expect(result).toMatchObject({ ok: false, error: { code, isSchemaLost: true } });

      if (more.isSchemaWritten !== undefined) {
        expect((result.error as { isSchemaWritten?: true }).isSchemaWritten ?? false).toBe(
          more.isSchemaWritten,
        );
      }

      expect(result).not.toHaveProperty('isLost');
      expect(result).not.toHaveProperty('restored');
      expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();

      if (act !== save) {
        expect(result.isWritten).toBe(false);

        // The namesake that came in the middle made its files after `before`
        if (!label.includes('between')) {
          expect(await world.snap()).toEqual(before);
        }
      }
    }

    await world.healthy();
  });
});

describe('the same answer without the sign when X is not lost', () => {
  const foreignInside = (world: World) =>
    world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_third', 'third')));

  interface SharedPathCase {
    arrange: (world: World, one: Window) => unknown;
    act: (one: Window) => Promise<Said>;
    code: string;
  }

  const rows: [string, SharedPathCase][] = [
    [
      'X and a live Y share the contracts path',
      {
        arrange: (world) =>
          world.edit((all) => [...all, { id: 'sch_y', file: 'schemas/X.json', name: 'x' }]),
        act: contracts,
        code: 'contracts_path_conflict',
      },
    ],
    [
      'the entry is there, x.json is of another: contracts',
      { arrange: foreignInside, act: contracts, code: 'schema_mismatch' },
    ],
    [
      'the entry is there, x.json is of another: started over',
      { arrange: foreignInside, act: startOver, code: 'schema_mismatch' },
    ],
    [
      'the entry is there, x.json is of another: saved',
      { arrange: foreignInside, act: save, code: 'schema_mismatch' },
    ],
    [
      'only project.json was rolled back: saved',
      { arrange: (world) => drop(world, SCHEMA_X.id), act: save, code: OK },
    ],
    [
      'only project.json was rolled back: contracts',
      { arrange: (world) => drop(world, SCHEMA_X.id), act: contracts, code: OK },
    ],
    [
      'only project.json was rolled back: started over',
      { arrange: (world) => drop(world, SCHEMA_X.id), act: startOver, code: OK },
    ],
    [
      'neither project.json nor x.json is there: saved',
      {
        arrange: async (world) => {
          await world.remove('project.json');
          await world.remove(SCHEMA_X.file);
        },
        act: save,
        code: OK,
      },
    ],
    [
      'project.json cannot be parsed: contracts',
      {
        arrange: (world) => world.put('project.json', '{oops'),
        act: contracts,
        code: 'manifest_unreadable',
      },
    ],
    [
      'project.json cannot be parsed: saved',
      {
        arrange: (world) => world.put('project.json', '{oops'),
        act: save,
        code: 'manifest_unreadable',
      },
    ],
    // A refusal the loss has nothing to do with
    [
      'the entry is gone, x.json is of a newer format: contracts',
      {
        arrange: async (world) => {
          await drop(world, SCHEMA_X.id);
          await world.put(
            SCHEMA_X.file,
            toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 99 }),
          );
        },
        act: contracts,
        code: 'newer_version',
      },
    ],
    [
      'the entry is gone, x.json is whole, the contracts cannot be written',
      {
        arrange: async (world, one) => {
          await drop(world, SCHEMA_X.id);
          one.storage.break('writeText', CONTRACTS_PATH_X);
        },
        act: contracts,
        code: 'io',
      },
    ],
  ];

  it.each(rows)('%s', async (_label, { arrange, act, code }) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
    const one = await world.open();

    await arrange(world, one);
    const result = await act(one);

    expect(result.ok).toBe(code === OK);

    if (!result.ok) {
      expect(result.error!.code).toBe(code);
    }

    expect(result).not.toHaveProperty('isLost');
    expect(result.error ?? {}).not.toHaveProperty('isSchemaLost');

    if (!result.ok) {
      expect(result).not.toHaveProperty('restored');
    }
  });

  it.each([
    ['saved', save],
    ['contracts', contracts],
  ])('X was deleted in this very window: %s', async (_label, act) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
    const one = await world.open();

    ok(await one.drop(SCHEMA_X.id));
    const result = await act(one);

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(result.error).not.toHaveProperty('isSchemaLost');
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
  });
});

describe('`lost` is what the last pass found, not the first one', () => {
  it('the first pass finds X, by the second read X is gone with its file: the repeat says lost', async () => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
    const one = await world.open();

    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await drop(world, SCHEMA_X.id);
      await world.remove(SCHEMA_X.file);
    });

    expect(await save(one)).toMatchObject({ ok: true, isLost: true, restored: [SCHEMA_X.id] });
  });

  it('lost at the first pass, by the second read the entry is back at another path: the repeat does not', async () => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
    const one = await world.open();

    await removed(world);

    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await world.put('schemas/back.json', toJsonText(schemaOf(SCHEMA_X.id, 'x')));
      await world.edit((all) => [
        ...all,
        { id: SCHEMA_X.id, file: 'schemas/back.json', name: 'x' },
      ]);
    });

    const said = await save(one);

    expect(said.ok).toBe(true);
    expect(said).not.toHaveProperty('isLost');
    expect(said).not.toHaveProperty('restored');
    expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/back.json');
  });

  it('the refusal of the repeat after such a return has no sign either', async () => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
    const one = await world.open();

    await removed(world);

    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await world.put('schemas/back.json', toJsonText(schemaOf('sch_third', 'third')));
      await world.edit((all) => [
        ...all,
        { id: SCHEMA_X.id, file: 'schemas/back.json', name: 'x' },
      ]);
    });

    const said = await save(one);

    expect(said).toMatchObject({
      ok: false,
      error: { code: 'schema_mismatch', isSchemaWritten: true },
    });
    expect(said.error).not.toHaveProperty('isSchemaLost');
  });
});

describe('`restored`: every operation that writes project.json names the entries it brought back', () => {
  const OPS: [string, (one: Window) => Promise<Said>][] = [
    ['saves Z', (one) => one.save(SCHEMA_Z.id, 'edit')],
    ['writes the contracts of Z', (one) => one.contracts(SCHEMA_Z.id, '/edit')],
    ['starts Z over', (one) => one.startOver(SCHEMA_Z.id)],
    ['creates a schema', (one) => one.create('new')],
    ['creates a schema named as a lost one', (one) => one.create('x')],
    ['renames Z', (one) => one.rename(SCHEMA_Z.id, 'New')],
    ['deletes Z', (one) => one.drop(SCHEMA_Z.id)],
    ['saves X itself', (one) => one.save(SCHEMA_X.id, 'edit')],
    ['writes the contracts of X itself', (one) => one.contracts(SCHEMA_X.id, '/edit')],
    ['starts X over', (one) => one.startOver(SCHEMA_X.id)],
    ['renames X itself', (one) => one.rename(SCHEMA_X.id, 'New')],
  ];
  const idsOf = async (world: World) => (await world.places()).map(([id]) => id);

  /** A write of the contracts and a new schema also answer with what the window knows of the file from now on. */
  function answerKeys(label: string, keys: string[]): string[] {
    const isOfContracts = label.includes('contracts') || label.startsWith('starts');

    if (isOfContracts) {
      return ['base', ...keys];
    }

    if (label.startsWith('creates')) {
      return [...keys, 'sheet'].sort();
    }

    return keys;
  }

  it.each(OPS)('%s, X and D are gone from project.json only', async (label, act) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const one = await world.open();
    const known = one.project.manifest.schemas.map((entry) => entry.id);

    await drop(world, SCHEMA_X.id, SCHEMA_D.id);
    const before = await idsOf(world);
    const result = await act(one);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    const back = (await idsOf(world)).filter((id) => !before.includes(id) && known.includes(id));

    expect(back).toEqual([SCHEMA_X.id, SCHEMA_D.id]);
    expect(result.restored).toEqual(back);
    // Beside the value, not inside: the project the window goes on with does not carry it
    expect(JSON.stringify(result.value)).not.toContain('restored');

    // The next answer speaks of itself
    const next: Said =
      label === 'deletes Z' ? await one.save(SCHEMA_X.id, 'n') : await one.save(SCHEMA_Z.id, 'n');

    expect(next.ok).toBe(true);
    expect(Object.keys(next).sort()).toEqual(['ok', 'value']);
  });

  it.each(OPS.slice(0, 7))('%s, X is gone with its files: it is not named', async (_label, act) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const one = await world.open();

    ok(await (await world.open()).drop(SCHEMA_X.id));
    const result = await act(one);

    expect(result.ok).toBe(true);
    expect(result).not.toHaveProperty('restored');
    expect(result).not.toHaveProperty('isLost');
    expect(await idsOf(world)).not.toContain(SCHEMA_X.id);
  });

  it.each(OPS)('%s, nothing is gone: neither key is there', async (label, act) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const result = await act(await world.open());

    expect(Object.keys(result).sort()).toEqual(answerKeys(label, ['ok', 'value']));
  });

  // The write that creates the file brings back every entry it holds
  it.each(OPS)('%s, project.json is gone whole: every entry is named', async (label, act) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const one = await world.open();

    await world.remove('project.json');
    const result = await act(one);

    if (label.startsWith('creates')) {
      // A new schema is not made in a folder that is no project any more
      expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
      expect(result.error).not.toHaveProperty('isSchemaLost');

      return;
    }

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual(answerKeys(label, ['ok', 'restored', 'value']));
    const left =
      label === 'deletes Z' ? [SCHEMA_X.id, SCHEMA_D.id] : [SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_D.id];
    const now = (await idsOf(world)).filter((id) =>
      [SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_D.id].includes(id),
    );

    expect(now).toEqual(left);
    expect(result.restored).toEqual(await idsOf(world));
  });

  it('two entries gone, one with its files: only the one written is named', async () => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const one = await world.open();

    ok(await (await world.open()).drop(SCHEMA_X.id));
    await drop(world, SCHEMA_D.id);
    expect(await one.save(SCHEMA_Z.id, 'edit')).toMatchObject({
      ok: true,
      restored: [SCHEMA_D.id],
    });
    expect((await idsOf(world)).sort()).toEqual([SCHEMA_D.id, SCHEMA_Z.id].sort());
  });

  it('project.json could not be written: nothing is named, and the next success names it', async () => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const one = await world.open();

    await drop(world, SCHEMA_X.id);
    one.storage.break('writeText', 'project.json');
    const refused = await one.rename(SCHEMA_Z.id, 'New');

    expect(refused.ok).toBe(false);
    expect(refused).not.toHaveProperty('restored');
    one.storage.mend();
    expect(await one.rename(SCHEMA_Z.id, 'New')).toMatchObject({
      ok: true,
      restored: [SCHEMA_X.id],
    });
  });
});
