// @vitest-environment node
// The entry of X is corrected between the two reads of `project.json` of one operation: where the result goes.
import { describe, expect, it, vi } from 'vitest';
import { WHEN } from '@/storage/testing/write-moments';
import {
  OF_Y,
  SCHEMA_Q,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  ok,
  part,
  schemaOf,
  toJsonText,
  without,
} from '@tests/storage/stale-project/support';
import type { RawEntry, Window, World } from '@tests/storage/stale-project/support';
import type { WindowAct } from '@tests/storage/stale-project/edits';
import {
  removeWorldsAfterEach,
  KINDS,
  createWorld,
  CONTRACTS_PATH_X,
  TWO,
  MOVED,
  MOVED_CONTRACTS_PATH,
  during,
  point,
  carry,
  entryOfX,
  reads,
  saveByWindow,
  renameByWindow,
  writeContractsByWindow,
  startOverByWindow,
} from './moves';

// The fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});

vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

removeWorldsAfterEach();

/** The files whose inside is of X, whatever they are called; copies aside. */
async function filesOfX(world: World): Promise<string[]> {
  const out: string[] = [];

  for (const [name, content] of Object.entries(await world.snap())) {
    if (name === 'project.json' || name.endsWith('.bak.json')) {
      continue;
    }

    const { id, schemaId } = JSON.parse(content) as { id?: string; schemaId?: string };

    if ((id ?? schemaId) === SCHEMA_X.id) {
      out.push(name);
    }
  }

  return out.sort();
}

describe.each(KINDS)('[%s]', (kind) => {
  describe('the entry of X was corrected in the middle: the result is where the entry points', () => {
    const cases: [
      string,
      string,
      WindowAct,
      (world: World, one: Window, result: never) => Promise<void>,
    ][] = [
      [
        'save',
        SCHEMA_X.file,
        saveByWindow,
        async (world) => {
          expect(markOf(JSON.parse(await world.get(MOVED)))).toBe('edit');
          expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
        },
      ],
      [
        'rename',
        SCHEMA_X.file,
        renameByWindow,
        async (world) => {
          expect((await entryOfX(world))!.name).toBe('New');
          // The rest of the content is that of moved.json
          expect(JSON.parse(await world.get(MOVED))).toEqual({
            ...schemaOf(SCHEMA_X.id, 'x', 'theirs'),
            name: 'New',
          });
        },
      ],
      [
        'contracts',
        CONTRACTS_PATH_X,
        writeContractsByWindow,
        async (world) => {
          expect(ok(await (await world.open()).loadContracts(SCHEMA_X.id))).toEqual({
            kind: 'ours',
            doc: contractsOf(SCHEMA_X.id, '/edit'),
          });
        },
      ],
      [
        'start over',
        CONTRACTS_PATH_X,
        startOverByWindow,
        async (world, _one, result) => {
          expect(JSON.parse(await world.get(MOVED_CONTRACTS_PATH))).toEqual({
            formatVersion: 1,
            schemaId: SCHEMA_X.id,
            edges: {},
          });
          const { aside } = (result as { value: { aside: string } }).value;

          expect(aside).toMatch(/\.bak\.json$/);
          expect(JSON.parse(await world.inner.readText(aside))).toEqual(contractsOf(SCHEMA_X.id));
        },
      ],
    ];

    it.each(
      cases.flatMap(([label, file, act, check]) =>
        WHEN.map((when) => [label, when, { file, act, check }] as const),
      ),
    )('%s, %s', async (name, when, { file, act, check }) => {
      const world = await createWorld(kind);
      const one = await world.open();
      let theirs: RawEntry[] = [];
      const fired = during(one, { when, file }, async () => {
        await carry(world);

        if (name === 'rename') {
          await world.put(MOVED, toJsonText(schemaOf(SCHEMA_X.id, 'x', 'theirs')));
        }

        theirs = await world.entries();
      });
      const others = part(await world.snap(), [SCHEMA_Z.file, 'schemas/z.contracts.json']);

      const result = await act(one);

      expect(fired()).toBe(1);
      ok(result as never);
      // One repeat, no more
      expect(reads(one)).toBe(4);
      expect(one.fileOf(SCHEMA_X.id)).toBe(MOVED);
      expect(await filesOfX(world)).toEqual([MOVED_CONTRACTS_PATH, MOVED]);
      await check(world, one, result as never);
      // The entry of X differs in what the operation sets, nothing else in project.json does
      const now = await world.entries();

      expect(now.map((listedEntry) => [listedEntry.id, listedEntry.file])).toEqual(
        theirs.map((listedEntry) => [listedEntry.id, listedEntry.file]),
      );
      expect(now.find((listedEntry) => listedEntry.id === SCHEMA_Z.id)).toEqual(
        theirs.find((listedEntry) => listedEntry.id === SCHEMA_Z.id),
      );
      expect(part(await world.snap(), Object.keys(others))).toEqual(others);
      await world.healthy();
      // The window goes on from there without another repeat
      one.storage.log = [];
      ok((await saveByWindow(one)) as never);
      expect(reads(one)).toBe(2);
      expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
    });

    it('the entry came back while x-2.json was written: the edit is in x.json, x-2.json is gone', async () => {
      const world = await createWorld(kind);
      const one = await world.open();
      const entry = (await entryOfX(world))!;
      const own = await world.get(SCHEMA_X.file);

      await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
      await world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_third', 'third')));
      const fired = during(one, { when: 'after the write', file: TWO }, async () => {
        expect(markOf(JSON.parse(await world.get(TWO)))).toBe('edit');
        await world.put(SCHEMA_X.file, own);
        await world.edit((all) => [entry, ...all]);
      });

      ok((await saveByWindow(one)) as never);
      expect(fired()).toBe(1);
      expect(await world.places()).toEqual([
        [SCHEMA_X.id, SCHEMA_X.file],
        [SCHEMA_Z.id, SCHEMA_Z.file],
      ]);
      expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
      expect(await world.has(TWO)).toBe(false);
      expect(await filesOfX(world)).toEqual([CONTRACTS_PATH_X, SCHEMA_X.file]);
      await world.healthy();
    });
  });

  describe('the repeat is refused: what X had is on the disk, project.json is the other program’s', () => {
    const refusals: [string, string, WindowAct, string, (world: World) => Promise<void>][] = [
      ['rename', SCHEMA_X.file, renameByWindow, 'not_found', (world) => point(world, MOVED)],
      ['save', SCHEMA_X.file, saveByWindow, 'unsafe_path', (world) => point(world, '../x.json')],
      [
        'contracts',
        CONTRACTS_PATH_X,
        writeContractsByWindow,
        'contracts_path_conflict',
        async (world) => {
          await world.put(
            'schemas/x-3.contracts.json',
            toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name)),
          );
          await point(world, 'schemas/x-3.json');
          await world.edit((all) => [
            ...all,
            { id: SCHEMA_Q.id, file: 'schemas/x-3.contracts.json', name: SCHEMA_Q.name },
          ]);
        },
      ],
    ];

    it.each(
      refusals.flatMap((refusal) => WHEN.map((when) => [refusal[0], when, refusal] as const)),
    )('%s, %s', async (name, when, [, file, act, code, change]) => {
      const world = await createWorld(kind);
      const one = await world.open();
      const before = part(await world.snap(), OF_Y);
      let then: Record<string, string> = {};
      const fired = during(one, { when, file }, async () => {
        await change(world);
        then = await world.snap();
      });

      const result = await act(one);

      expect(fired()).toBe(1);
      expect(result).toMatchObject({ ok: false, error: { code } });

      if (name === 'contracts') {
        expect(result).toMatchObject({ isWritten: false });
      }

      const after = await world.snap();

      expect(after['project.json']).toBe(then['project.json']);
      // The former file is there: the rename put it back, a write left its own edit in it
      expect(JSON.parse(after[SCHEMA_X.file]!).id).toBe(SCHEMA_X.id);
      expect(JSON.parse(after[CONTRACTS_PATH_X]!).schemaId).toBe(SCHEMA_X.id);

      if (name === 'rename') {
        expect(part(after, OF_Y)).toEqual(before);
      }

      if (name === 'save') {
        expect(markOf(JSON.parse(after[SCHEMA_X.file]!))).toBe('edit');
      }

      expect(without(after, ...OF_Y)).toEqual(without(then, ...OF_Y));
      // The window keeps the copy it had, so its work is still of X
      expect(one.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    });

    it.each<[string, WindowAct]>([
      ['save', saveByWindow],
      ['rename', renameByWindow],
      ['contracts', writeContractsByWindow],
      ['start over', startOverByWindow],
    ])(
      '%s: another path at every read is io on project.json after one repeat',
      async (name, act) => {
        const world = await createWorld(kind);
        const one = await world.open();
        const isContractsPath = name === 'contracts' || name === 'start over';
        let count = 0;
        const again = async (): Promise<void> => {
          const from = (await entryOfX(world))!.file;

          count += 1;
          const to = `schemas/m${count}.json`;

          await world.put(to, await world.get(from));
          await point(world, to);
          one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, again);
        };

        one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, again);
        const result = await act(one);

        expect(result).toMatchObject({
          ok: false,
          error: { code: 'io', path: world.path('project.json') },
        });

        if (isContractsPath) {
          expect(result).toMatchObject({ isWritten: false });
        }

        expect(count).toBe(2);
        expect(reads(one)).toBe(4);
        expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/m2.json');
        // Nothing of X was removed
        expect(await filesOfX(world)).toEqual(
          expect.arrayContaining([SCHEMA_X.file, CONTRACTS_PATH_X, 'schemas/m1.json']),
        );
        expect(one.storage.log.filter((call) => call.op === 'remove')).toEqual([]);
        await world.healthy();
      },
    );
  });

  it.each<[string, WindowAct]>([
    ['the contracts are written', writeContractsByWindow],
    ['the contracts are started over', startOverByWindow],
  ])(
    'X was deleted with its contracts after the write, a namesake has x.json: %s',
    async (_label, act) => {
      const world = await createWorld(kind);
      const previous = await world.get(CONTRACTS_PATH_X);
      const one = await world.open();
      let then: Record<string, string> = {};
      const fired = during(one, { when: 'after the write', file: CONTRACTS_PATH_X }, async () => {
        const two = await world.open();

        ok(await two.drop(SCHEMA_X.id));
        ok(await two.create('x'));
        then = await world.snap();
        expect(then[CONTRACTS_PATH_X]).toBeUndefined();
      });
      const result = (await act(one)) as { ok: boolean; aside: string | null };

      expect(fired()).toBe(1);
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict' },
        isWritten: false,
      });
      expect(await world.snap()).toEqual(then);

      if (act === startOverByWindow) {
        expect(await world.inner.readText(result.aside!)).toBe(previous);
      } else {
        expect(result.aside).toBeNull();
      }

      await world.healthy();
    },
  );

  describe('a rename, the path of X changed hands after its write: the file is as the other program left it', () => {
    const giveToSchemaQ = async (world: World) => {
      await carry(world);
      await world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'work of Q')));
      await world.edit((all) => [
        ...all,
        { id: SCHEMA_Q.id, file: SCHEMA_X.file, name: SCHEMA_Q.name },
      ]);
    };

    const swap = async (world: World) => {
      await world.swap(SCHEMA_X.file, SCHEMA_Z.file);
      await world.swap(CONTRACTS_PATH_X, 'schemas/z.contracts.json');
      await world.edit((all) =>
        all.map((listedEntry) => ({
          ...listedEntry,
          file: listedEntry.id === SCHEMA_X.id ? SCHEMA_Z.file : SCHEMA_X.file,
        })),
      );
    };

    it.each<[string, (world: World) => Promise<void>, string | null]>([
      ['X is in moved.json, x.json is of Q', giveToSchemaQ, null],
      ['X and Z are swapped', swap, null],
      [
        'x.json is of Q, moved.json is not there',
        async (world) => {
          await giveToSchemaQ(world);
          await world.remove(MOVED);
        },
        'not_found',
      ],
      [
        'x.json is gone, project.json is broken',
        async (world) => {
          await world.remove(SCHEMA_X.file);
          await world.put('project.json', '{oops');
        },
        'manifest_unreadable',
      ],
    ])('%s', async (_label, act, code) => {
      const world = await createWorld(kind);
      const one = await world.open();
      let then: Record<string, string> = {};
      const fired = during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
        expect(JSON.parse(await world.get(SCHEMA_X.file)).name).toBe('New');
        await act(world);
        then = await world.snap();
      });

      const result = await renameByWindow(one);

      expect(fired()).toBe(1);
      const after = await world.snap();

      expect(after[SCHEMA_X.file]).toBe(then[SCHEMA_X.file]);

      if (code !== null) {
        // Nothing at all is written after a refusal, and no file comes back
        expect(result).toMatchObject({ ok: false, error: { code } });
        expect(after).toEqual(then);

        return;
      }

      ok(result as never);
      const file = (await world.fileOf(SCHEMA_X.id))!;

      expect(without(after, 'project.json', file)).toEqual(without(then, 'project.json', file));
      expect(JSON.parse(after[file]!)).toEqual({ ...JSON.parse(then[file]!), name: 'New' });
      expect((await entryOfX(world))!.name).toBe('New');

      for (const listedEntry of await world.entries()) {
        expect(JSON.parse(after[listedEntry.file]!).id).toBe(listedEntry.id);
      }

      expect(one.fileOf(SCHEMA_X.id)).toBe(file);
      await world.healthy();
    });
  });

  /** Window 2 deletes X right after the write of `act`; `then` is the disk after that. */
  async function deletedByTwo(act: WindowAct) {
    const world = await createWorld(kind);
    const one = await world.open();
    const previous = await world.get(CONTRACTS_PATH_X);
    let then: Record<string, string> = {};
    const fired = during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
      ok(await (await world.open()).drop(SCHEMA_X.id));
      then = await world.snap();
      expect([then[SCHEMA_X.file], then[CONTRACTS_PATH_X]]).toEqual([undefined, undefined]);
    });

    const result = await act(one);

    return { world, one, result, previous, then, fired };
  }

  /** No entry is left without its file, whatever the answer is. */
  async function expectFilesOfEntries(world: World): Promise<Record<string, string>> {
    const after = await world.snap();
    const files = (await world.entries()).map((listedEntry) => listedEntry.file);

    expect(files.filter((file) => after[file] === undefined)).toEqual([]);

    return after;
  }

  it.each<[string, WindowAct]>([['save', saveByWindow]])(
    '%s, window 2 deletes X with its files after the write, nobody takes the path',
    async (_name, act) => {
      const { world, one, result, then, fired } = await deletedByTwo(act);

      expect(fired()).toBe(1);
      const after = await expectFilesOfEntries(world);

      // One repeat: its refusal comes before a second look at project.json
      expect(reads(one)).toBe(4);
      ok(result as never);
      expect(await entryOfX(world)).toMatchObject({ file: SCHEMA_X.file, name: SCHEMA_X.name });
      expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
      expect(without(after, 'project.json', SCHEMA_X.file)).toEqual(without(then, 'project.json'));
      // The contracts of X were deleted with it; the window writes them again under the schema that is back
      ok((await writeContractsByWindow(one)) as never);

      await world.healthy();
    },
  );

  it.each<[string, WindowAct, string]>([
    ['rename', renameByWindow, 'not_found'],
    ['contracts', writeContractsByWindow, 'schema_not_found'],
    ['start over', startOverByWindow, 'schema_not_found'],
  ])(
    '%s, window 2 deletes X with its files after the write, nobody takes the path',
    async (name, act, code) => {
      const { world, one, result, previous, then, fired } = await deletedByTwo(act);

      expect(fired()).toBe(1);
      const after = await expectFilesOfEntries(world);

      // One repeat: its refusal comes before a second look at project.json
      expect(reads(one)).toBe(3);
      expect(result).toMatchObject({ ok: false, error: { code } });
      expect(after).toEqual(then);

      if (name !== 'rename') {
        expect(result).toMatchObject({ isWritten: false });
      }

      if (name === 'start over') {
        expect(await world.inner.readText((result as unknown as { aside: string }).aside)).toBe(
          previous,
        );
      }

      // The window still has X: its next save brings the schema back
      ok((await saveByWindow(one)) as never);
      expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);

      await world.healthy();
    },
  );

  describe('the folder schemas/ cannot be listed when a free name is looked for: none is taken blindly', () => {
    const THIRD = toJsonText(schemaOf('sch_third', 'third', 'of the third'));
    const OF_SCHEMA_Q = toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q'));
    const lose = (world: World) =>
      world.edit((all) => all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
    const giveToSchemaQ = async (world: World) => {
      await lose(world);
      await world.put(SCHEMA_X.file, OF_SCHEMA_Q);
      await world.edit((all) => [
        ...all,
        { id: SCHEMA_Q.id, file: SCHEMA_X.file, name: SCHEMA_Q.name },
      ]);
    };

    /** `x-2.json` is of a schema that no entry names: only the listing shows that the name is in use. */
    const withThird = async () => {
      const world = await createWorld(kind);

      await world.put(TWO, THIRD);

      return { world, one: await world.open() };
    };

    const noFolder = (world: World) => ({
      ok: false,
      error: { code: 'io', path: world.path('schemas') },
    });

    it('a save of X, its path was given to Q before: refused, nothing is written', async () => {
      const { world, one } = await withThird();

      await giveToSchemaQ(world);
      const before = await world.snap();

      one.storage.break('list', 'schemas');
      expect(await saveByWindow(one)).toMatchObject(noFolder(world));
      expect(await world.snap()).toEqual(before);
      // The folder is read again: the same save takes the next name that is free
      one.storage.mend();
      ok((await saveByWindow(one)) as never);
      expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/x-3.json');
      expect(await world.get(TWO)).toBe(THIRD);
    });

    it.each<[string, (world: World) => Promise<unknown>]>([
      ['its path is given to Q', giveToSchemaQ],
      [
        'its entry is lost and its file is of another',
        async (world) => {
          await lose(world);
          await world.put(SCHEMA_X.file, OF_SCHEMA_Q);
        },
      ],
    ])('a save of X, %s in the middle: refused, all is as the other left it', async (_, act) => {
      const { world, one } = await withThird();
      let then: Record<string, string> = {};
      const fired = during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
        await act(world);
        then = await world.snap();
        one.storage.break('list', 'schemas');
      });

      expect(await saveByWindow(one)).toMatchObject(noFolder(world));
      expect(fired()).toBe(1);
      expect(await world.snap()).toEqual(then);
    });

    it('a save of Z: X gets a name of its own id in the list of the window and is not written', async () => {
      const { world, one } = await withThird();

      await giveToSchemaQ(world);
      one.storage.break('list', 'schemas');
      ok(await one.save(SCHEMA_Z.id, 'edit'));
      // No file is taken blindly, and the file of Q is not kept
      expect(one.fileOf(SCHEMA_X.id)).toBe('schemas/x-sch-x.json');
      expect(await world.places()).toEqual([
        [SCHEMA_Z.id, SCHEMA_Z.file],
        [SCHEMA_Q.id, SCHEMA_X.file],
      ]);
      expect([await world.get(SCHEMA_X.file), await world.get(TWO)]).toEqual([OF_SCHEMA_Q, THIRD]);
    });

    it('a new schema, its name is given to Q in the middle: refused, both files are whole', async () => {
      const world = await createWorld(kind, [SCHEMA_Z]);

      await world.put(TWO, THIRD);
      const one = await world.open();
      let then: Record<string, string> = {};
      const fired = during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
        await world.put(SCHEMA_X.file, OF_SCHEMA_Q);
        await world.edit((all) => [
          ...all,
          { id: SCHEMA_Q.id, file: SCHEMA_X.file, name: SCHEMA_Q.name },
        ]);
        then = await world.snap();
        one.storage.break('list', 'schemas');
      });

      expect(await one.create('x')).toMatchObject(noFolder(world));
      expect(fired()).toBe(1);
      expect(await world.snap()).toEqual(then);
    });
  });

  describe('the path of the contracts was corrected, a file of a newer format lies there: refused', () => {
    const newerOf = (id: string) =>
      toJsonText({ ...contractsOf(id, '/theirs'), formatVersion: 99 });

    for (const { what, whose, when, id, act } of [
      ['of X', SCHEMA_X.id],
      ['of Z', SCHEMA_Z.id],
      ['of a schema that is not in the project', 'sch_gone'],
    ].flatMap(([whose, id]) =>
      (['before the operation', 'in the middle of it'] as const).flatMap((when) => [
        { what: 'written', whose: whose!, when, id: id!, act: writeContractsByWindow },
        { what: 'started over', whose: whose!, when, id: id!, act: startOverByWindow },
      ]),
    )) {
      it(`the contracts are ${what}, the file is ${whose}, ${when}`, async () => {
        const world = await createWorld(kind);
        const one = await world.open();
        const previous = await world.get(CONTRACTS_PATH_X);
        const theirs = newerOf(id);
        const move = async () => {
          await world.put(MOVED, await world.get(SCHEMA_X.file));
          await world.put(MOVED_CONTRACTS_PATH, theirs);
          await point(world, MOVED);
        };

        const isMidway = when === 'in the middle of it';
        let then: Record<string, string> = {};

        if (isMidway) {
          one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
            await move();
            then = await world.snap();
          });
        } else {
          await move();
          then = await world.snap();
        }

        const result = (await act(one)) as unknown as { aside: string | null };

        expect(result).toMatchObject({
          ok: false,
          error: { code: 'newer_version', path: world.path(MOVED_CONTRACTS_PATH) },
          isWritten: false,
        });
        expect(await world.get(MOVED_CONTRACTS_PATH)).toBe(theirs);
        // No copy of that file; the first pass of a start over had made one of the former contracts
        expect(await world.snap()).toEqual(then);

        if (isMidway && what === 'started over') {
          expect(await world.inner.readText(result.aside!)).toBe(previous);
        } else {
          expect(result.aside).toBeNull();
        }
      });
    }
  });

  it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
    ['saves Z', (one) => one.save(SCHEMA_Z.id, 'edit')],
    ['saves X', saveByWindow],
    ['renames X', renameByWindow],
  ])(
    'the contracts path of X is the schema file of Q, the entry of X is gone, the window %s',
    async (_label, act) => {
      const world = await createWorld(kind, [{ ...SCHEMA_X, hasContracts: false }, SCHEMA_Z]);
      const one = await world.open();
      const ofSchemaQ: RawEntry = {
        id: SCHEMA_Q.id,
        file: CONTRACTS_PATH_X,
        name: SCHEMA_Q.name,
        more: 1,
      };

      await world.put(CONTRACTS_PATH_X, toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q')));
      await world.edit((all) => [
        ...all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id),
        ofSchemaQ,
      ]);
      const content = await world.get(CONTRACTS_PATH_X);

      ok((await act(one)) as never);

      expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
      expect(await world.has(TWO)).toBe(false);
      expect((await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_Q.id)).toEqual(
        ofSchemaQ,
      );
      expect(await world.get(CONTRACTS_PATH_X)).toBe(content);

      // The contracts of X still have no place: they are not written into the file of Q
      for (const write of [
        writeContractsByWindow,
        startOverByWindow,
        (opened: Window) => opened.contracts(SCHEMA_X.id, '/1', { kind: 'absent' }),
      ]) {
        expect(await write(one)).toMatchObject({
          ok: false,
          error: { code: 'contracts_path_conflict' },
          isWritten: false,
        });
      }

      expect(await world.get(CONTRACTS_PATH_X)).toBe(content);
      // Neither the deletion of X nor a new schema of its name touches the file of Q
      ok(await one.drop(SCHEMA_X.id));
      expect(await world.has(SCHEMA_X.file)).toBe(false);
      expect(await world.get(CONTRACTS_PATH_X)).toBe(content);
      const made = ok(await one.create('x'));

      expect(await world.fileOf(made.schema.id)).toBe(TWO);
      expect(await world.get(CONTRACTS_PATH_X)).toBe(content);
      await world.healthy();
    },
  );
});
