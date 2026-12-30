// @vitest-environment node
// SSD-798, stage A (tester): what the storage says of a schema that is gone from project.json. S-1 and S-2 of
// the ticket (`isLost`, `isSchemaLost`), and `restored`: the ids an operation brought back,
// compared with project.json before and after.
import { describe, expect, it } from 'vitest';
import { D, X, Z, memoryWorld, namesake, ok, schemaOf, text } from './support';
import type { Window, World } from './support';

const XC = 'schemas/x.contracts.json';
const drop = (w: World, ...ids: string[]) =>
  w.edit((all) => all.filter((e) => !ids.includes(e.id)));
const removed = async (w: World) => ok(await (await w.open()).drop(X.id));
const takenByY = (w: World) => namesake(w);
const third = async (w: World) => {
  await removed(w);
  await w.put(X.file, text(schemaOf('sch_third', 'third')));
};

interface Said {
  ok: boolean;
  value?: unknown;
  isLost?: unknown;
  restored?: unknown;
  isWritten?: unknown;
  error?: { code: string; isSchemaLost?: unknown; isSchemaWritten?: unknown; schemaId?: string };
}
const save = (one: Window) => one.save(X.id, 'edit') as Promise<Said>;
const contracts = (one: Window) => one.contracts(X.id, '/edit') as Promise<Said>;
const startOver = (one: Window) => one.startOver(X.id) as Promise<Said>;
const OK = 'saved';

describe('S-1 a lost X is named, in a success and in a refusal', () => {
  type Row = [
    string,
    (w: World, one: Window) => unknown,
    (one: Window) => Promise<Said>,
    string,
    { schemaWritten?: boolean },
  ];
  const rows: Row[] = [
    ['X removed: saved', removed, save, OK, {}],
    ['a namesake: saved', takenByY, save, OK, {}],
    [
      'X removed, x.json cannot be written',
      async (w, one) => {
        await removed(w);
        one.st.break('writeText', X.file);
      },
      save,
      'io',
      { schemaWritten: false },
    ],
    [
      'a namesake, x-2.json is written, project.json cannot be',
      async (w, one) => {
        await takenByY(w);
        one.st.break('writeText', 'project.json');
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
      (w, one) =>
        one.st.before('readText', 'project.json', 2, async () => void (await takenByY(w))),
      contracts,
      'contracts_path_conflict',
      {},
    ],
    [
      'the path is given to Y between the two reads: saved',
      (w, one) =>
        one.st.before('readText', 'project.json', 2, async () => void (await takenByY(w))),
      save,
      OK,
      {},
    ],
  ];

  it.each(rows)('%s', async (label, arrange, act, code, more) => {
    const w = await memoryWorld([X, Z]);
    const one = await w.open();

    await arrange(w, one);
    const before = await w.snap();
    const r = await act(one);

    if (code === OK) {
      expect(r).toMatchObject({ ok: true, isLost: true, restored: [X.id] });
      expect(await w.fileOf(X.id)).toBeDefined();
    } else {
      expect(r).toMatchObject({ ok: false, error: { code, isSchemaLost: true } });

      if (more.schemaWritten !== undefined) {
        expect((r.error as { isSchemaWritten?: true }).isSchemaWritten ?? false).toBe(
          more.schemaWritten,
        );
      }

      expect(r).not.toHaveProperty('isLost');
      expect(r).not.toHaveProperty('restored');
      expect(await w.fileOf(X.id)).toBeUndefined();

      if (act !== save) {
        expect(r.isWritten).toBe(false);

        // the namesake that came in the middle made its files after `before`
        if (!label.includes('between')) {
          expect(await w.snap()).toEqual(before);
        }
      }
    }

    await w.healthy();
  });
});

describe('S-2 the same answer without the sign when X is not lost', () => {
  const foreignInside = (w: World) => w.put(X.file, text(schemaOf('sch_third', 'third')));
  const rows: [
    string,
    (w: World, one: Window) => unknown,
    (one: Window) => Promise<Said>,
    string,
  ][] = [
    [
      'X and a live Y share the contracts path',
      (w) => w.edit((all) => [...all, { id: 'sch_y', file: 'schemas/X.json', name: 'x' }]),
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
    ['only project.json was rolled back: saved', (w) => drop(w, X.id), save, OK],
    ['only project.json was rolled back: contracts', (w) => drop(w, X.id), contracts, OK],
    ['only project.json was rolled back: started over', (w) => drop(w, X.id), startOver, OK],
    [
      'neither project.json nor x.json is there: saved',
      async (w) => {
        await w.remove('project.json');
        await w.remove(X.file);
      },
      save,
      OK,
    ],
    [
      'project.json cannot be parsed: contracts',
      (w) => w.put('project.json', '{oops'),
      contracts,
      'manifest_unreadable',
    ],
    [
      'project.json cannot be parsed: saved',
      (w) => w.put('project.json', '{oops'),
      save,
      'manifest_unreadable',
    ],
    // a refusal the loss has nothing to do with (the decision on step 1 of the plan)
    [
      'the entry is gone, x.json is of a newer format: contracts',
      async (w) => {
        await drop(w, X.id);
        await w.put(X.file, text({ ...schemaOf(X.id, 'x'), formatVersion: 99 }));
      },
      contracts,
      'newer_version',
    ],
    [
      'the entry is gone, x.json is whole, the contracts cannot be written',
      async (w, one) => {
        await drop(w, X.id);
        one.st.break('writeText', XC);
      },
      contracts,
      'io',
    ],
  ];

  it.each(rows)('%s', async (_label, arrange, act, code) => {
    const w = await memoryWorld([X, Z]);
    const one = await w.open();

    await arrange(w, one);
    const r = await act(one);

    expect(r.ok).toBe(code === OK);

    if (!r.ok) {
      expect(r.error!.code).toBe(code);
    }

    expect(r).not.toHaveProperty('isLost');
    expect(r.error ?? {}).not.toHaveProperty('isSchemaLost');

    if (!r.ok) {
      expect(r).not.toHaveProperty('restored');
    }
  });

  it.each([
    ['saved', save],
    ['contracts', contracts],
  ])('X was deleted in this very window: %s', async (_label, act) => {
    const w = await memoryWorld([X, Z]);
    const one = await w.open();

    ok(await one.drop(X.id));
    one.ours = () => ({ kind: 'ours', file: XC });
    const r = await act(one);

    expect(r).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(r.error).not.toHaveProperty('isSchemaLost');
    expect(await w.fileOf(X.id)).toBeUndefined();
  });
});

describe('`lost` is what the last pass found, not the first one', () => {
  it('the first pass finds X, by the second read X is gone with its file: the repeat says lost', async () => {
    const w = await memoryWorld([X, Z]);
    const one = await w.open();

    one.st.before('readText', 'project.json', 2, async () => {
      await drop(w, X.id);
      await w.remove(X.file);
    });
    expect(await save(one)).toMatchObject({ ok: true, isLost: true, restored: [X.id] });
  });

  it('lost at the first pass, by the second read the entry is back at another path: the repeat does not', async () => {
    const w = await memoryWorld([X, Z]);
    const one = await w.open();

    await removed(w);
    one.st.before('readText', 'project.json', 2, async () => {
      await w.put('schemas/back.json', text(schemaOf(X.id, 'x')));
      await w.edit((all) => [...all, { id: X.id, file: 'schemas/back.json', name: 'x' }]);
    });
    const r = await save(one);

    expect(r.ok).toBe(true);
    expect(r).not.toHaveProperty('isLost');
    expect(r).not.toHaveProperty('restored');
    expect(await w.fileOf(X.id)).toBe('schemas/back.json');
  });

  it('the refusal of the repeat after such a return has no sign either', async () => {
    const w = await memoryWorld([X, Z]);
    const one = await w.open();

    await removed(w);
    one.st.before('readText', 'project.json', 2, async () => {
      await w.put('schemas/back.json', text(schemaOf('sch_third', 'third')));
      await w.edit((all) => [...all, { id: X.id, file: 'schemas/back.json', name: 'x' }]);
    });
    const r = await save(one);

    expect(r).toMatchObject({
      ok: false,
      error: { code: 'schema_mismatch', isSchemaWritten: true },
    });
    expect(r.error).not.toHaveProperty('isSchemaLost');
  });
});

describe('`restored`: every operation that writes project.json names the entries it brought back', () => {
  const OPS: [string, (one: Window) => Promise<Said>][] = [
    ['saves Z', (one) => one.save(Z.id, 'edit')],
    ['writes the contracts of Z', (one) => one.contracts(Z.id, '/edit')],
    ['starts Z over', (one) => one.startOver(Z.id)],
    ['creates a schema', (one) => one.create('new')],
    ['creates a schema named as a lost one', (one) => one.create('x')],
    ['renames Z', (one) => one.rename(Z.id, 'New')],
    ['deletes Z', (one) => one.drop(Z.id)],
    ['saves X itself', (one) => one.save(X.id, 'edit')],
    ['writes the contracts of X itself', (one) => one.contracts(X.id, '/edit')],
    ['starts X over', (one) => one.startOver(X.id)],
    ['renames X itself', (one) => one.rename(X.id, 'New')],
  ];
  const idsOf = async (w: World) => (await w.places()).map(([id]) => id);

  it.each(OPS)('%s, X and D are gone from project.json only', async (label, act) => {
    const w = await memoryWorld([X, Z, D]);
    const one = await w.open();
    const known = one.project.manifest.schemas.map((e) => e.id);

    await drop(w, X.id, D.id);
    const before = await idsOf(w);
    const r = await act(one);

    expect(r.ok, JSON.stringify(r)).toBe(true);
    const back = (await idsOf(w)).filter((id) => !before.includes(id) && known.includes(id));

    expect(back).toEqual([X.id, D.id]);
    expect(r.restored).toEqual(back);
    // beside the value, not inside: the project the window goes on with does not carry it
    expect(JSON.stringify(r.value)).not.toContain('restored');

    // the next answer speaks of itself
    const next: Said =
      label === 'deletes Z' ? await one.save(X.id, 'n') : await one.save(Z.id, 'n');

    expect(next.ok).toBe(true);
    expect(Object.keys(next).sort()).toEqual(['ok', 'value']);
  });

  it.each(OPS.slice(0, 7))('%s, X is gone with its files: it is not named', async (_label, act) => {
    const w = await memoryWorld([X, Z, D]);
    const one = await w.open();

    ok(await (await w.open()).drop(X.id));
    const r = await act(one);

    expect(r.ok).toBe(true);
    expect(r).not.toHaveProperty('restored');
    expect(r).not.toHaveProperty('isLost');
    expect(await idsOf(w)).not.toContain(X.id);
  });

  it.each(OPS)('%s, nothing is gone: neither key is there', async (_label, act) => {
    const w = await memoryWorld([X, Z, D]);
    const r = await act(await w.open());

    expect(Object.keys(r).sort()).toEqual(['ok', 'value']);
  });

  // SSD-877: the write that creates the file brings back every entry it holds
  it.each(OPS)('%s, project.json is gone whole: every entry is named', async (label, act) => {
    const w = await memoryWorld([X, Z, D]);
    const one = await w.open();

    await w.remove('project.json');
    const r = await act(one);

    if (label.startsWith('creates')) {
      // a new schema is not made in a folder that is no project any more
      expect(r).toMatchObject({ ok: false, error: { code: 'not_found' } });
      expect(r.error).not.toHaveProperty('isSchemaLost');

      return;
    }

    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(Object.keys(r).sort()).toEqual(['ok', 'restored', 'value']);
    const left = label === 'deletes Z' ? [X.id, D.id] : [X.id, Z.id, D.id];
    const now = (await idsOf(w)).filter((id) => [X.id, Z.id, D.id].includes(id));

    expect(now).toEqual(left);
    expect(r.restored).toEqual(await idsOf(w));
  });

  it('two entries gone, one with its files: only the one written is named', async () => {
    const w = await memoryWorld([X, Z, D]);
    const one = await w.open();

    ok(await (await w.open()).drop(X.id));
    await drop(w, D.id);
    expect(await one.save(Z.id, 'edit')).toMatchObject({ ok: true, restored: [D.id] });
    expect((await idsOf(w)).sort()).toEqual([D.id, Z.id].sort());
  });

  it('project.json could not be written: nothing is named, and the next success names it', async () => {
    const w = await memoryWorld([X, Z, D]);
    const one = await w.open();

    await drop(w, X.id);
    one.st.break('writeText', 'project.json');
    const refused = await one.rename(Z.id, 'New');

    expect(refused.ok).toBe(false);
    expect(refused).not.toHaveProperty('restored');
    one.st.mend();
    expect(await one.rename(Z.id, 'New')).toMatchObject({ ok: true, restored: [X.id] });
  });
});
