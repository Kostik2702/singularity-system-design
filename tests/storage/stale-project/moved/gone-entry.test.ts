// @vitest-environment node
// The entry of X is gone by the second read, or a rename is rolled back: the file of X says what follows.
import { describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_Q,
  SCHEMA_X,
  SCHEMA_Z,
  markOf,
  memoryWorld,
  ok,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import type { WindowAct } from '@tests/storage/stale-project/edits';
import {
  removeWorldsAfterEach,
  CONTRACTS_PATH_X,
  TWO,
  MOVED,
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

describe('the entry of X is gone by the second read: its file says what follows', () => {
  const lose = (world: World) =>
    world.edit((all) => all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
  const FOREIGN = toJsonText(schemaOf('sch_third', 'third'));
  /** What another program puts into the file of X; undefined leaves the file as the operation wrote it. */
  const BACK: [string, string | undefined][] = [
    ['of X', undefined],
    [
      'of X in a newer format',
      toJsonText({ ...schemaOf(SCHEMA_X.id, 'x', 'theirs'), formatVersion: 99 }),
    ],
    ['without an id', toJsonText({ formatVersion: 1, name: 'x' })],
    ['not JSON', '{oops'],
    ['one that cannot be read', undefined],
  ];
  const OPS: [string, WindowAct][] = [
    ['save', saveByWindow],
    ['rename', renameByWindow],
    ['contracts', writeContractsByWindow],
    ['start over', startOverByWindow],
  ];
  /** On the first pass, or on the repeat after `carry` made the path moved.json. */
  const PASS = ['the first pass', 'the repeat'] as const;

  async function losing(
    pass: (typeof PASS)[number],
    change: (world: World, file: string) => unknown,
  ) {
    const world = await memoryWorld();
    const one = await world.open();
    const file = pass === 'the repeat' ? MOVED : SCHEMA_X.file;
    let then: Record<string, string> = {};
    const loss = async () => {
      await lose(world);
      await change(world, file);
      then = await world.snap();
    };

    if (pass === 'the first pass') {
      one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, loss);
    } else {
      one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () => carry(world));
      one.storage.before({ op: 'readText', ends: 'project.json', nth: 4 }, loss);
    }

    return { world, one, file, theirs: () => then };
  }

  for (const { op, pass, what, content, act } of PASS.flatMap((pass) =>
    BACK.flatMap(([what, content]) => OPS.map(([op, act]) => ({ op, pass, what, content, act }))),
  )) {
    it(`${op}, ${pass}, the file is ${what}: the entry comes back to it, no more passes`, async () => {
      const { world, one, file, theirs } = await losing(pass, async (losingWorld, at) => {
        if (content !== undefined) {
          await losingWorld.put(at, content);
        }

        if (what === 'one that cannot be read') {
          one.storage.break('readBytes', at);
        }
      });

      ok((await act(one)) as never);
      expect(reads(one)).toBe(pass === 'the repeat' ? 4 : 2);
      expect(await world.places()).toEqual([
        [SCHEMA_Z.id, SCHEMA_Z.file],
        [SCHEMA_X.id, file],
      ]);
      expect(one.fileOf(SCHEMA_X.id)).toBe(file);
      // The file is left as it was at that moment, whatever is in it
      expect(await world.get(file)).toBe(theirs()[file]);
      const schema = JSON.parse(theirs()[file]!.replace('{oops', '{}'));

      if (what === 'of X' && op === 'save') {
        expect(markOf(schema)).toBe('edit');
      }

      if (what === 'of X' && op === 'rename') {
        expect(schema.name).toBe('New');
      }
    });
  }

  it.each([
    ['save', saveByWindow, null],
    ['rename', renameByWindow, 'schema_not_found'],
    ['contracts', writeContractsByWindow, 'schema_mismatch'],
    ['start over', startOverByWindow, 'schema_mismatch'],
  ] as const)(
    '%s, the file is of another: one repeat, that file is whole',
    async (op, act, code) => {
      const { world, one, theirs } = await losing('the first pass', (losingWorld, at) =>
        losingWorld.put(at, FOREIGN),
      );
      const result = await act(one);

      expect(await world.get(SCHEMA_X.file)).toBe(FOREIGN);
      expect(reads(one)).toBe(code === null ? 4 : 3);

      if (code === null) {
        ok(result as never);
        expect(await world.fileOf(SCHEMA_X.id)).toBe(TWO);
        expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
      } else {
        expect(result).toMatchObject({ ok: false, error: { code } });

        // What was written lies at the path, whatever became of the schema file
        if (op !== 'rename') {
          expect(result).toMatchObject({ isWritten: true });
        }

        expect(await world.snap()).toEqual(theirs());
      }
    },
  );

  it.each(
    OPS.flatMap(([op, act]) =>
      (['gone', 'of another'] as const).map((what) => [op, what, act] as const),
    ),
  )(
    '%s, lost on the repeat, the file is %s: io on project.json, no third pass',
    async (op, what, act) => {
      const { world, one, theirs } = await losing('the repeat', (losingWorld, at) =>
        what === 'gone' ? losingWorld.remove(at) : losingWorld.put(at, FOREIGN),
      );
      const result = await act(one);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'io', path: world.path('project.json') },
      });

      if (op === 'contracts' || op === 'start over') {
        expect(result).toMatchObject({ isWritten: true });
      }

      expect(reads(one)).toBe(4);
      expect(await world.snap()).toEqual(theirs());
    },
  );

  it.each(PASS.flatMap((pass) => OPS.map(([op, act]) => [op, pass, act] as const)))(
    '%s, %s, the path is given to Q with the entry gone: no pass more, Q is whole',
    async (op, pass, act) => {
      const { world, one, file } = await losing(pass, async (losingWorld, at) => {
        await losingWorld.put(at, toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q')));
        await losingWorld.edit((all) => [
          ...all,
          { id: SCHEMA_Q.id, file: at, name: SCHEMA_Q.name },
        ]);
      });
      const result = await act(one);

      expect(reads(one)).toBe(pass === 'the repeat' ? 4 : 2);
      expect(await world.get(file)).toBe(toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q')));
      expect((await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_Q.id)).toEqual(
        {
          id: SCHEMA_Q.id,
          file,
          name: SCHEMA_Q.name,
        },
      );

      if (op === 'save') {
        ok(result as never);
        expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
      } else {
        const code = op === 'rename' ? 'schema_not_found' : 'contracts_path_conflict';

        expect(result).toMatchObject({ ok: false, error: { code } });

        if (op !== 'rename') {
          expect(result).toMatchObject({ isWritten: false });
        }

        expect(await entryOfX(world)).toBeUndefined();
      }

      await world.healthy();
    },
  );

  it.each([
    // Written once more beside the schema that is gone, and the answer says so
    [
      'written',
      {
        act: writeContractsByWindow,
        path: '/edit',
        answer: { ok: true, isLost: true, value: { aside: null } },
      },
    ],
    [
      'started over',
      {
        act: startOverByWindow,
        path: undefined,
        answer: {
          ok: false,
          error: { code: 'schema_not_found', isSchemaLost: true },
          isWritten: true,
        },
      },
    ],
  ] as const)(
    'the contracts are %s and lie there, the schema file is gone: they stay, the entry does not come back',
    async (_label, { act, path, answer }) => {
      const { world, one, theirs } = await losing('the first pass', (losingWorld, at) =>
        losingWorld.remove(at),
      );

      expect(await act(one)).toMatchObject(answer);
      expect(await world.snap()).toEqual(theirs());
      const doc = JSON.parse(await world.get(CONTRACTS_PATH_X));

      expect([doc.schemaId, doc.edges.e_1?.[0].path]).toEqual([SCHEMA_X.id, path]);
      expect(await entryOfX(world)).toBeUndefined();
    },
  );

  it.each<[string, WindowAct]>([
    ['save', saveByWindow],
    ['contracts', writeContractsByWindow],
  ])('%s, the entry was gone at the first read and comes back: one pass', async (_op, act) => {
    const world = await memoryWorld();
    const one = await world.open();

    await lose(world);
    ok((await act(one)) as never);
    expect(reads(one)).toBe(2);
    expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
  });
});

describe('what the rollback of a rename finds in the file', () => {
  it('X was copied to moved.json and repointed: the former file goes after the repeat, not before', async () => {
    const world = await memoryWorld();
    const one = await world.open();

    during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
      await world.put(MOVED, await world.get(SCHEMA_X.file));
      await point(world, MOVED);
    });

    let left: string | undefined;

    one.storage.before({ op: 'writeText', ends: MOVED, nth: 1 }, async () => {
      left = await world.get(SCHEMA_X.file);
    });

    ok((await renameByWindow(one)) as never);
    // It was put back to what it was before the rename
    expect(left).toBe(toJsonText(schemaOf(SCHEMA_X.id, 'x')));
    expect(await world.has(SCHEMA_X.file)).toBe(false);
    expect((await entryOfX(world))!.file).toBe(MOVED);
    await world.healthy();
  });

  it.each<[string, string | null]>([
    ['is of another schema', toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q'))],
    [
      'is of X in a newer format',
      toJsonText({ ...schemaOf(SCHEMA_X.id, 'x', 'theirs'), formatVersion: 99 }),
    ],
    ['has no id', toJsonText({ formatVersion: 1, name: 'x' })],
    ['is not JSON', '{oops'],
    ['is gone', null],
  ])('project.json is not written, the file %s by then: it is left so', async (_label, there) => {
    const world = await memoryWorld();
    const one = await world.open();

    one.storage.break('writeText', 'project.json');
    let then: Record<string, string> = {};

    during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
      await (there === null ? world.remove(SCHEMA_X.file) : world.put(SCHEMA_X.file, there));
      then = await world.snap();
    });

    expect(await renameByWindow(one)).toMatchObject({
      ok: false,
      error: { code: 'io', path: world.path('project.json') },
    });
    expect(await world.snap()).toEqual(then);
  });

  it('the file cannot be read by then: the error of project.json is told, the next save makes the names agree', async () => {
    const world = await memoryWorld();
    const one = await world.open();

    one.storage.break('writeText', 'project.json');
    during(one, { when: 'after the write', file: SCHEMA_X.file }, async () =>
      one.storage.break('readBytes', SCHEMA_X.file),
    );
    expect(await renameByWindow(one)).toMatchObject({
      ok: false,
      error: { code: 'io', path: world.path('project.json') },
    });
    expect(one.storage.log.filter((call) => call.op === 'writeBytes')).toEqual([]);
    expect(JSON.parse(await world.get(SCHEMA_X.file)).name).toBe('New');
    one.storage.mend();
    ok((await saveByWindow(one)) as never);
    expect([
      (await entryOfX(world))!.name,
      JSON.parse(await world.get(SCHEMA_X.file)).name,
    ]).toEqual(['x', 'x']);
  });
});
