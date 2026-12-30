// @vitest-environment node
// SSD-798, stage A (tester): what the storage says of a schema that is gone from project.json. S-1 and S-2 of
// the ticket (`isLost`, `isSchemaLost`), and `restored`: the ids an operation brought back,
// compared with project.json before and after.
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

describe('S-1 a lost X is named, in a success and in a refusal', () => {
  type Row = [
    string,
    (world: World, one: Window) => unknown,
    (one: Window) => Promise<Said>,
    string,
    { schemaWritten?: boolean },
  ];
  const rows: Row[] = [
    ['X removed: saved', removed, save, OK, {}],
    ['a namesake: saved', takenByY, save, OK, {}],
    [
      'X removed, x.json cannot be written',
      async (world, one) => {
        await removed(world);
        one.storage.break('writeText', SCHEMA_X.file);
      },
      save,
      'io',
      { schemaWritten: false },
    ],
    [
      'a namesake, x-2.json is written, project.json cannot be',
      async (world, one) => {
        await takenByY(world);
        one.storage.break('writeText', 'project.json');
      },
      save,
      'io',
      { schemaWritten: true },
    ],
    ['X removed: contracts', removed, contracts, 'schema_not_found', {}],
    ['X removed: started over', removed, startOver, 'schema_not_found', {}],
    ['a namesake: contracts', takenByY, contracts, 'contracts_path_conflict', {}],
    ['a namesake: started over', takenByY, startOver, 'contracts_path_conflict', {}],
    ['a third schema in x.json: contracts', third, contracts, 'schema_mismatch', {}],
    ['a third schema in x.json: started over', third, startOver, 'schema_mismatch', {}],
    [
      'the path is given to Y between the two reads: contracts',
      (world, one) =>
        one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
          await takenByY(world);
        }),
      contracts,
      'contracts_path_conflict',
      {},
    ],
    [
      'the path is given to Y between the two reads: saved',
      (world, one) =>
        one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
          await takenByY(world);
        }),
      save,
      OK,
      {},
    ],
  ];

  it.each(rows)('%s', async (label, arrange, act, code, more) => {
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

      if (more.schemaWritten !== undefined) {
        expect((result.error as { isSchemaWritten?: true }).isSchemaWritten ?? false).toBe(
          more.schemaWritten,
        );
      }

      expect(result).not.toHaveProperty('isLost');
      expect(result).not.toHaveProperty('restored');
      expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();

      if (act !== save) {
        expect(result.isWritten).toBe(false);

        // the namesake that came in the middle made its files after `before`
        if (!label.includes('between')) {
          expect(await world.snap()).toEqual(before);
        }
      }
    }

    await world.healthy();
  });
});

describe('S-2 the same answer without the sign when X is not lost', () => {
  const foreignInside = (world: World) =>
    world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_third', 'third')));
  const rows: [
    string,
    (world: World, one: Window) => unknown,
    (one: Window) => Promise<Said>,
    string,
  ][] = [
    [
      'X and a live Y share the contracts path',
      (world) => world.edit((all) => [...all, { id: 'sch_y', file: 'schemas/X.json', name: 'x' }]),
      contracts,
      'contracts_path_conflict',
    ],
    [
      'the entry is there, x.json is of another: contracts',
      foreignInside,
      contracts,
      'schema_mismatch',
    ],
    [
      'the entry is there, x.json is of another: started over',
      foreignInside,
      startOver,
      'schema_mismatch',
    ],
    ['the entry is there, x.json is of another: saved', foreignInside, save, 'schema_mismatch'],
    ['only project.json was rolled back: saved', (world) => drop(world, SCHEMA_X.id), save, OK],
    [
      'only project.json was rolled back: contracts',
      (world) => drop(world, SCHEMA_X.id),
      contracts,
      OK,
    ],
    [
      'only project.json was rolled back: started over',
      (world) => drop(world, SCHEMA_X.id),
      startOver,
      OK,
    ],
    [
      'neither project.json nor x.json is there: saved',
      async (world) => {
        await world.remove('project.json');
        await world.remove(SCHEMA_X.file);
      },
      save,
      OK,
    ],
    [
      'project.json cannot be parsed: contracts',
      (world) => world.put('project.json', '{oops'),
      contracts,
      'manifest_unreadable',
    ],
    [
      'project.json cannot be parsed: saved',
      (world) => world.put('project.json', '{oops'),
      save,
      'manifest_unreadable',
    ],
    // a refusal the loss has nothing to do with (the decision on step 1 of the plan)
    [
      'the entry is gone, x.json is of a newer format: contracts',
      async (world) => {
        await drop(world, SCHEMA_X.id);
        await world.put(
          SCHEMA_X.file,
          toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 99 }),
        );
      },
      contracts,
      'newer_version',
    ],
    [
      'the entry is gone, x.json is whole, the contracts cannot be written',
      async (world, one) => {
        await drop(world, SCHEMA_X.id);
        one.storage.break('writeText', CONTRACTS_PATH_X);
      },
      contracts,
      'io',
    ],
  ];

  it.each(rows)('%s', async (_label, arrange, act, code) => {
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
    one.ours = () => ({ kind: 'ours', file: CONTRACTS_PATH_X });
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
    // beside the value, not inside: the project the window goes on with does not carry it
    expect(JSON.stringify(result.value)).not.toContain('restored');

    // the next answer speaks of itself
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

  it.each(OPS)('%s, nothing is gone: neither key is there', async (_label, act) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const result = await act(await world.open());

    expect(Object.keys(result).sort()).toEqual(['ok', 'value']);
  });

  // SSD-877: the write that creates the file brings back every entry it holds
  it.each(OPS)('%s, project.json is gone whole: every entry is named', async (label, act) => {
    const world = await memoryWorld([SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const one = await world.open();

    await world.remove('project.json');
    const result = await act(one);

    if (label.startsWith('creates')) {
      // a new schema is not made in a folder that is no project any more
      expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
      expect(result.error).not.toHaveProperty('isSchemaLost');

      return;
    }

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual(['ok', 'restored', 'value']);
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
