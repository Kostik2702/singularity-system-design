// @vitest-environment node
// The entry of X is corrected, comes back, is given away or is deleted between the two reads of project.json of one
// operation, on every storage.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageEntry } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createDiskBackend } from '@tests/storage/support';
import {
  OF_Y,
  SCHEMA_Q,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  markOf,
  memoryWorld,
  ok,
  part,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { RawEntry, Seed, Window, World } from './support';

// the fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});
vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

/** Memory that does not tell the case of names, as APFS and NTFS: a file keeps the name it was made with. */
class CaselessMemory extends MemoryStorage {
  private readonly made = new Map<string, string>();
  private at(path: string): string {
    const name = this.made.get(path.toLowerCase());

    if (name === undefined) {
      this.made.set(path.toLowerCase(), path);
    }

    return name ?? path;
  }
  override readText(path: string): Promise<string> {
    return super.readText(this.at(path));
  }
  override readBytes(path: string): Promise<Uint8Array> {
    return super.readBytes(this.at(path));
  }
  override writeText(path: string, content: string): Promise<void> {
    return super.writeText(this.at(path), content);
  }
  override writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return super.writeBytes(this.at(path), bytes);
  }
  override exists(path: string): Promise<boolean> {
    return super.exists(this.at(path));
  }
  override list(dir: string): Promise<StorageEntry[]> {
    return super.list(this.at(dir));
  }
  override async remove(path: string): Promise<void> {
    await super.remove(this.at(path));
    this.made.delete(path.toLowerCase());
  }
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});
const KINDS = ['memory', 'memory with fileId', 'tauri adapter', 'disk'] as const;

type Kind = (typeof KINDS)[number];

async function createWorld(
  kind: Kind,
  seeds: readonly Seed[] = [SCHEMA_X, SCHEMA_Z],
): Promise<World> {
  if (kind === 'disk') {
    const backend = await createDiskBackend();

    cleanups.push(backend.cleanup);

    return makeWorld(backend.adapter, backend.root, seeds);
  }

  if (kind === 'tauri adapter') {
    fake.reset();

    return makeWorld(createTauriStorage(), '/work', seeds);
  }

  return memoryWorld(seeds, { hasFileIds: kind === 'memory with fileId' });
}

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const TWO = 'schemas/x-2.json';
const MOVED = 'schemas/moved.json';
const MOVED_CONTRACTS_PATH = 'schemas/moved.contracts.json';

type When = 'before the write' | 'after the write';
const WHEN: When[] = ['before the write', 'after the write'];

interface Moment {
  when: When;
  file: string;
}

/**
 * Runs `act` once inside the next operation: right before its write of `file`, or right after it (at the second read).
 */
function during(one: Window, { when, file }: Moment, act: () => Promise<unknown>): () => number {
  let fired = 0;
  const run = async (): Promise<void> => {
    await act();
    fired += 1;
  };

  if (when === 'before the write') {
    one.storage.before({ op: 'writeText', ends: file, nth: 1 }, run);
  } else {
    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, run);
  }

  return () => fired;
}

function point(world: World, file: string) {
  return world.edit((all) =>
    all.map((listedEntry) =>
      listedEntry.id === SCHEMA_X.id ? { ...listedEntry, file } : listedEntry,
    ),
  );
}

async function carry(world: World): Promise<void> {
  // the file of the other program differs from what the window had: what a repeat keeps is that of moved.json
  await world.move(SCHEMA_X.file, MOVED);
  await world.move(CONTRACTS_PATH_X, MOVED_CONTRACTS_PATH);
  await point(world, MOVED);
}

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

async function entryOfX(world: World): Promise<RawEntry | undefined> {
  return (await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);
}

function reads(one: Window): number {
  return one.storage.log.filter(
    (call) => call.op === 'readText' && call.path.endsWith('project.json'),
  ).length;
}

type Act = (one: Window) => Promise<{ ok: boolean }>;

function saveByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.save(SCHEMA_X.id, 'edit');
}

function renameByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.rename(SCHEMA_X.id, 'New');
}

function writeContractsByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.contracts(SCHEMA_X.id, '/edit');
}

function startOverByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.startOver(SCHEMA_X.id);
}

describe.each(KINDS)('[%s]', (kind) => {
  describe('S-52 the entry of X was corrected in the middle: the result is where the entry points', () => {
    const cases: [
      string,
      string,
      Act,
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
          // the rest of the content is that of moved.json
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
      // one repeat, no more
      expect(reads(one)).toBe(4);
      expect(one.fileOf(SCHEMA_X.id)).toBe(MOVED);
      expect(await filesOfX(world)).toEqual([MOVED_CONTRACTS_PATH, MOVED]);
      await check(world, one, result as never);
      // the entry of X differs in what the operation sets, nothing else in project.json does
      const now = await world.entries();

      expect(now.map((listedEntry) => [listedEntry.id, listedEntry.file])).toEqual(
        theirs.map((listedEntry) => [listedEntry.id, listedEntry.file]),
      );
      expect(now.find((listedEntry) => listedEntry.id === SCHEMA_Z.id)).toEqual(
        theirs.find((listedEntry) => listedEntry.id === SCHEMA_Z.id),
      );
      expect(part(await world.snap(), Object.keys(others))).toEqual(others);
      await world.healthy();
      // the window goes on from there without another repeat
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

  describe('S-53 the repeat is refused: what X had is on the disk, project.json is the other program’s', () => {
    const refusals: [string, string, Act, string, (world: World) => Promise<void>][] = [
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
      // the former file is there: the rename put it back, a write left its own edit in it
      expect(JSON.parse(after[SCHEMA_X.file]!).id).toBe(SCHEMA_X.id);
      expect(JSON.parse(after[CONTRACTS_PATH_X]!).schemaId).toBe(SCHEMA_X.id);

      if (name === 'rename') {
        expect(part(after, OF_Y)).toEqual(before);
      }

      if (name === 'save') {
        expect(markOf(JSON.parse(after[SCHEMA_X.file]!))).toBe('edit');
      }

      expect(without(after, ...OF_Y)).toEqual(without(then, ...OF_Y));
      // the window keeps the copy it had, so its work is still of X
      expect(one.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    });

    it.each<[string, Act]>([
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
        // nothing of X was removed
        expect(await filesOfX(world)).toEqual(
          expect.arrayContaining([SCHEMA_X.file, CONTRACTS_PATH_X, 'schemas/m1.json']),
        );
        expect(one.storage.log.filter((call) => call.op === 'remove')).toEqual([]);
        await world.healthy();
      },
    );
  });

  it.each<[string, Act]>([
    ['the contracts are written', writeContractsByWindow],
    ['the contracts are started over', startOverByWindow],
  ])(
    'S-54 X was deleted with its contracts after the write, a namesake has x.json: %s',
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

  describe('S-57 a rename, the path of X changed hands after its write: the file is as the other program left it', () => {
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
        // nothing at all is written after a refusal, and no file comes back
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
  async function deletedByTwo(act: Act) {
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

  it.each<[string, Act]>([['save', saveByWindow]])(
    'S-58 %s, window 2 deletes X with its files after the write, nobody takes the path',
    async (_name, act) => {
      const { world, one, result, then, fired } = await deletedByTwo(act);

      expect(fired()).toBe(1);
      const after = await expectFilesOfEntries(world);

      // one repeat: its refusal comes before a second look at project.json
      expect(reads(one)).toBe(4);
      ok(result as never);
      expect(await entryOfX(world)).toMatchObject({ file: SCHEMA_X.file, name: SCHEMA_X.name });
      expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
      expect(without(after, 'project.json', SCHEMA_X.file)).toEqual(without(then, 'project.json'));
      // the contracts of X were deleted with it; the window writes them again under the schema that is back
      ok((await writeContractsByWindow(one)) as never);

      await world.healthy();
    },
  );

  it.each<[string, Act, string]>([
    ['rename', renameByWindow, 'not_found'],
    ['contracts', writeContractsByWindow, 'schema_not_found'],
    ['start over', startOverByWindow, 'schema_not_found'],
  ])(
    'S-58 %s, window 2 deletes X with its files after the write, nobody takes the path',
    async (name, act, code) => {
      const { world, one, result, previous, then, fired } = await deletedByTwo(act);

      expect(fired()).toBe(1);
      const after = await expectFilesOfEntries(world);

      // one repeat: its refusal comes before a second look at project.json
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

      // the window still has X: its next save brings the schema back
      ok((await saveByWindow(one)) as never);
      expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);

      await world.healthy();
    },
  );

  describe('FR-7 the folder schemas/ cannot be listed when a free name is looked for: none is taken blindly', () => {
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

    /** x-2.json is of a schema that no entry names: only the listing shows that the name is in use. */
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
      // the folder is read again: the same save takes the next name that is free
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
      // no file is taken blindly, and the file of Q is not kept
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

  describe('С-09 the path of the contracts was corrected, a file of a newer format lies there: refused', () => {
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
        // no copy of that file; the first pass of a start over had made one of the former contracts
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
    'S-55 the contracts path of X is the schema file of Q, the entry of X is gone, the window %s',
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

      // the contracts of X still have no place: they are not written into the file of Q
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
      // neither the deletion of X nor a new schema of its name touches the file of Q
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

describe.each(['disk', 'memory', 'memory that does not tell case'] as const)(
  'S-52 only the case of the path of X was corrected, [%s]',
  (kind) => {
    it.each(
      [
        ['save', SCHEMA_X.file, saveByWindow] as const,
        ['rename', SCHEMA_X.file, renameByWindow] as const,
        ['contracts', CONTRACTS_PATH_X, writeContractsByWindow] as const,
        ['start over', CONTRACTS_PATH_X, startOverByWindow] as const,
      ].flatMap(([name, file, act]) => WHEN.map((when) => [name, when, { file, act }] as const)),
    )('%s, %s: the only file of X stays', async (name, when, { file, act }) => {
      let world: World;

      if (kind === 'memory that does not tell case') {
        const inner = new CaselessMemory();

        await inner.mkdir('/work');
        world = await makeWorld(inner, '/work', [SCHEMA_X, SCHEMA_Z]);
      } else {
        world = await createWorld(kind);
      }

      const one = await world.open();
      const isCaseless = await world.has('schemas/X.JSON');

      if (kind !== 'disk') {
        expect(isCaseless).toBe(kind !== 'memory');
      }

      const fired = during(one, { when, file }, async () => {
        // where the disk tells the case, the other program renames the files
        if (!isCaseless) {
          await world.move(SCHEMA_X.file, 'schemas/X.json');
          await world.move(CONTRACTS_PATH_X, 'schemas/X.contracts.json');
        }

        await point(world, 'schemas/X.json');
      });

      ok((await act(one)) as never);
      expect(fired()).toBe(1);
      expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/X.json');
      expect(one.storage.log.filter((call) => call.op === 'remove')).toEqual([]);
      const schema = JSON.parse(await world.get('schemas/X.json'));
      const doc = JSON.parse(await world.get('schemas/X.contracts.json'));

      expect([schema.id, doc.schemaId]).toEqual([SCHEMA_X.id, SCHEMA_X.id]);

      if (name === 'save') {
        expect(markOf(schema)).toBe('edit');
      }

      if (name === 'rename') {
        expect(schema.name).toBe('New');
      }

      if (name === 'contracts') {
        expect(doc).toEqual(contractsOf(SCHEMA_X.id, '/edit'));
      }

      if (name === 'start over') {
        expect(doc.edges).toEqual({});
      }

      await world.healthy();
    });
  },
);

describe('G-53 the contracts file of a path given away, at the moment it is cleaned up', () => {
  const taken = async (world: World) => {
    const two = await world.open();

    ok(await two.drop(SCHEMA_X.id));
    ok(await two.create('x'));
  };

  it.each<[string, boolean, (world: World, one: Window) => void]>([
    ['cannot be read', true, (_, one) => one.storage.break('readBytes', CONTRACTS_PATH_X)],
    ['cannot be removed', true, (_, one) => one.storage.break('remove', CONTRACTS_PATH_X)],
    [
      'is gone between the read and the removal',
      false,
      (world, one) =>
        one.storage.before({ op: 'remove', ends: CONTRACTS_PATH_X, nth: 1 }, () =>
          world.remove(CONTRACTS_PATH_X),
        ),
    ],
  ])('%s: written %s', async (_label, isWritten, spoil) => {
    const world = await memoryWorld();
    const one = await world.open();

    one.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, () => taken(world));
    spoil(world, one);
    expect(await one.contracts(SCHEMA_X.id, '/edit')).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten,
    });
    expect(await world.has(CONTRACTS_PATH_X)).toBe(isWritten);
  });
});

describe('G-54 the contracts path of X is of another schema and x.json is not there', () => {
  const ofSchemaQ: RawEntry = { id: SCHEMA_Q.id, file: CONTRACTS_PATH_X, name: SCHEMA_Q.name };
  const toSchemaQ = (world: World) =>
    world.edit((all) => [
      ...all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id),
      ofSchemaQ,
    ]);

  it('a save of X takes a name whose contracts path is free, though Q has no file yet', async () => {
    const world = await memoryWorld([{ ...SCHEMA_X, hasContracts: false }, SCHEMA_Z]);
    const one = await world.open();

    await toSchemaQ(world);
    await world.remove(SCHEMA_X.file);
    ok((await saveByWindow(one)) as never);
    expect(await world.fileOf(SCHEMA_X.id)).toBe(TWO);
    ok((await writeContractsByWindow(one)) as never);
    expect((await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_Q.id)).toEqual(
      ofSchemaQ,
    );
    expect(await world.has(CONTRACTS_PATH_X)).toBe(false);
  });

  it('a save of Z: X stays in the list under a name where its contracts are its own', async () => {
    const world = await memoryWorld([{ ...SCHEMA_X, hasContracts: false }, SCHEMA_Z]);
    const one = await world.open();

    await toSchemaQ(world);
    await world.put(CONTRACTS_PATH_X, toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name)));
    await world.remove(SCHEMA_X.file);
    ok(await one.save(SCHEMA_Z.id, 'edit'));
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(ok(await one.loadContracts(SCHEMA_X.id))).toEqual({ kind: 'absent' });
  });

  it.each<[string, Act]>([
    ['written', writeContractsByWindow],
    ['started over', startOverByWindow],
  ])(
    'the path was given to Q after the contracts of X were %s: refused, Q is whole',
    async (_label, act) => {
      const world = await memoryWorld();
      const one = await world.open();
      const content = toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q'));
      const fired = during(one, { when: 'after the write', file: CONTRACTS_PATH_X }, async () => {
        await toSchemaQ(world);
        await world.put(CONTRACTS_PATH_X, content);
      });

      expect(await act(one)).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict' },
        isWritten: false,
      });
      expect(fired()).toBe(1);
      expect(await world.get(CONTRACTS_PATH_X)).toBe(content);
      expect((await world.entries()).map((listedEntry) => listedEntry.id)).toEqual([
        SCHEMA_Z.id,
        SCHEMA_Q.id,
      ]);
      await world.healthy();
    },
  );
});

it('the former file is left alone when another schema is inside by the end of the repeat', async () => {
  const world = await memoryWorld();
  const one = await world.open();
  const content = toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q'));

  during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
    await carry(world);
    await world.put(SCHEMA_X.file, content);
    await world.edit((all) => [
      ...all,
      { id: SCHEMA_Q.id, file: SCHEMA_X.file, name: SCHEMA_Q.name },
    ]);
  });
  ok((await saveByWindow(one)) as never);
  expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
  expect(await world.get(SCHEMA_X.file)).toBe(content);
  await world.healthy();
});

describe('G-57 the entry of X is gone by the second read: its file says what follows', () => {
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
  const OPS: [string, Act][] = [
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
      // the file is left as it was at that moment, whatever is in it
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

        // what was written lies at the path, whatever became of the schema file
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
    '%s, %s, the path is given to Q with the entry gone: no pass more, Q is whole (FR-16)',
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
    // written once more beside the schema that is gone, and the answer says so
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

  it.each<[string, Act]>([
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

describe('FR-21 what the rollback of a rename finds in the file', () => {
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
    // it was put back to what it was before the rename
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
