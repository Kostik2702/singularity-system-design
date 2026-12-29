// @vitest-environment node
// SSD-789, FR-16, FR-19, FR-21, G-52 ... G-57 (tester): the entry of X is corrected, comes back, is given away or is
// deleted between the two reads of project.json of one operation. Scenarios S-52 ... S-55, S-57, S-58 of the ticket on
// every storage.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageEntry } from '../../../src/common/types/storage/adapter';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { createTauriStorage } from '../../../src/storage/adapters/tauri';
import { fake } from '../../../src/storage/adapters/tauri/fake-plugin-fs';
import { createDiskBackend } from '../support';
import {
  OF_Y,
  Q,
  X,
  Z,
  contractsOf,
  makeWorld,
  markOf,
  memoryWorld,
  ok,
  part,
  schemaOf,
  text,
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
  async () => (await import('../../../src/storage/adapters/tauri/fake-plugin-fs')).fsModule,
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

async function world(kind: Kind, seeds: readonly Seed[] = [X, Z]): Promise<World> {
  if (kind === 'disk') {
    const b = await createDiskBackend();

    cleanups.push(b.cleanup);

    return makeWorld(b.adapter, b.root, seeds);
  }

  if (kind === 'tauri adapter') {
    fake.reset();

    return makeWorld(createTauriStorage(), '/work', seeds);
  }

  return memoryWorld(seeds, kind === 'memory with fileId');
}

const XC = 'schemas/x.contracts.json';
const TWO = 'schemas/x-2.json';
const MOVED = 'schemas/moved.json';
const MOVED_C = 'schemas/moved.contracts.json';

type When = 'before the write' | 'after the write';
const WHEN: When[] = ['before the write', 'after the write'];

/** Runs `act` once inside the next operation: right before its write of `file`, or right after it (at the second read). */
function during(one: Window, when: When, file: string, act: () => Promise<unknown>): () => number {
  let fired = 0;
  const run = async (): Promise<void> => {
    await act();
    fired += 1;
  };

  if (when === 'before the write') {
    one.st.before('writeText', file, 1, run);
  } else {
    one.st.before('readText', 'project.json', 2, run);
  }

  return () => fired;
}

const point = (w: World, file: string) =>
  w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file } : e)));

async function carry(w: World): Promise<void> {
  // the file of the other program differs from what the window had: what a repeat keeps is that of moved.json
  await w.move(X.file, MOVED);
  await w.move(XC, MOVED_C);
  await point(w, MOVED);
}

/** The files whose inside is of X, whatever they are called; copies aside. */
async function filesOfX(w: World): Promise<string[]> {
  const out: string[] = [];

  for (const [name, content] of Object.entries(await w.snap())) {
    if (name === 'project.json' || name.endsWith('.bak.json')) {
      continue;
    }

    const { id, schemaId } = JSON.parse(content) as { id?: string; schemaId?: string };

    if ((id ?? schemaId) === X.id) {
      out.push(name);
    }
  }

  return out.sort();
}

const entryOfX = async (w: World): Promise<RawEntry | undefined> =>
  (await w.entries()).find((e) => e.id === X.id);
const reads = (one: Window): number =>
  one.st.log.filter((c) => c.op === 'readText' && c.path.endsWith('project.json')).length;

type Act = (one: Window) => Promise<{ ok: boolean }>;
const SAVE: Act = (one) => one.save(X.id, 'edit');
const RENAME: Act = (one) => one.rename(X.id, 'New');
const CONTRACTS: Act = (one) => one.contracts(X.id, '/edit');
const START_OVER: Act = (one) => one.startOver(X.id);

describe.each(KINDS)('[%s]', (kind) => {
  describe('S-52 the entry of X was corrected in the middle: the result is where the entry points', () => {
    const cases: [string, string, Act, (w: World, one: Window, r: never) => Promise<void>][] = [
      [
        'save',
        X.file,
        SAVE,
        async (w) => {
          expect(markOf(JSON.parse(await w.get(MOVED)))).toBe('edit');
          expect(await w.markIn(X.id)).toBe('edit');
        },
      ],
      [
        'rename',
        X.file,
        RENAME,
        async (w) => {
          expect((await entryOfX(w))!.name).toBe('New');
          // the rest of the content is that of moved.json
          expect(JSON.parse(await w.get(MOVED))).toEqual({
            ...schemaOf(X.id, 'x', 'theirs'),
            name: 'New',
          });
        },
      ],
      [
        'contracts',
        XC,
        CONTRACTS,
        async (w) => {
          expect(ok(await (await w.open()).loadContracts(X.id))).toEqual({
            kind: 'ours',
            doc: contractsOf(X.id, '/edit'),
          });
        },
      ],
      [
        'start over',
        XC,
        START_OVER,
        async (w, _one, r) => {
          expect(JSON.parse(await w.get(MOVED_C))).toEqual({
            formatVersion: 1,
            schemaId: X.id,
            edges: {},
          });
          const { aside } = (r as { value: { aside: string } }).value;

          expect(aside).toMatch(/\.bak\.json$/);
          expect(JSON.parse(await w.inner.readText(aside))).toEqual(contractsOf(X.id));
        },
      ],
    ];

    it.each(cases.flatMap(([n, f, a, c]) => WHEN.map((when) => [n, when, f, a, c] as const)))(
      '%s, %s',
      async (name, when, file, act, check) => {
        const w = await world(kind);
        const one = await w.open();
        let theirs: RawEntry[] = [];
        const fired = during(one, when, file, async () => {
          await carry(w);

          if (name === 'rename') {
            await w.put(MOVED, text(schemaOf(X.id, 'x', 'theirs')));
          }

          theirs = await w.entries();
        });
        const others = part(await w.snap(), [Z.file, 'schemas/z.contracts.json']);

        const r = await act(one);

        expect(fired()).toBe(1);
        ok(r as never);
        // one repeat, no more
        expect(reads(one)).toBe(4);
        expect(one.fileOf(X.id)).toBe(MOVED);
        expect(await filesOfX(w)).toEqual([MOVED_C, MOVED]);
        await check(w, one, r as never);
        // the entry of X differs in what the operation sets, nothing else in project.json does
        const now = await w.entries();

        expect(now.map((e) => [e.id, e.file])).toEqual(theirs.map((e) => [e.id, e.file]));
        expect(now.find((e) => e.id === Z.id)).toEqual(theirs.find((e) => e.id === Z.id));
        expect(part(await w.snap(), Object.keys(others))).toEqual(others);
        await w.healthy();
        // the window goes on from there without another repeat
        one.st.log = [];
        ok((await SAVE(one)) as never);
        expect(reads(one)).toBe(2);
        expect(await w.markIn(X.id)).toBe('edit');
      },
    );

    it('the entry came back while x-2.json was written: the edit is in x.json, x-2.json is gone', async () => {
      const w = await world(kind);
      const one = await w.open();
      const entry = (await entryOfX(w))!;
      const own = await w.get(X.file);

      await w.edit((all) => all.filter((e) => e.id !== X.id));
      await w.put(X.file, text(schemaOf('sch_third', 'third')));
      const fired = during(one, 'after the write', TWO, async () => {
        expect(markOf(JSON.parse(await w.get(TWO)))).toBe('edit');
        await w.put(X.file, own);
        await w.edit((all) => [entry, ...all]);
      });

      ok((await SAVE(one)) as never);
      expect(fired()).toBe(1);
      expect(await w.places()).toEqual([
        [X.id, X.file],
        [Z.id, Z.file],
      ]);
      expect(await w.markIn(X.id)).toBe('edit');
      expect(await w.has(TWO)).toBe(false);
      expect(await filesOfX(w)).toEqual([XC, X.file]);
      await w.healthy();
    });
  });

  describe('S-53 the repeat is refused: what X had is on the disk, project.json is the other program’s', () => {
    const refusals: [string, string, Act, string, (w: World) => Promise<void>][] = [
      ['rename', X.file, RENAME, 'not_found', (w) => point(w, MOVED)],
      ['save', X.file, SAVE, 'unsafe_path', (w) => point(w, '../x.json')],
      [
        'contracts',
        XC,
        CONTRACTS,
        'contracts_path_conflict',
        async (w) => {
          await w.put('schemas/x-3.contracts.json', text(schemaOf(Q.id, Q.name)));
          await point(w, 'schemas/x-3.json');
          await w.edit((all) => [
            ...all,
            { id: Q.id, file: 'schemas/x-3.contracts.json', name: Q.name },
          ]);
        },
      ],
    ];

    it.each(refusals.flatMap((r) => WHEN.map((when) => [r[0], when, r] as const)))(
      '%s, %s',
      async (name, when, [, file, act, code, change]) => {
        const w = await world(kind);
        const one = await w.open();
        const before = part(await w.snap(), OF_Y);
        let then: Record<string, string> = {};
        const fired = during(one, when, file, async () => {
          await change(w);
          then = await w.snap();
        });

        const r = await act(one);

        expect(fired()).toBe(1);
        expect(r).toMatchObject({ ok: false, error: { code } });

        if (name === 'contracts') {
          expect(r).toMatchObject({ written: false });
        }

        const after = await w.snap();

        expect(after['project.json']).toBe(then['project.json']);
        // the former file is there: the rename put it back, a write left its own edit in it
        expect(JSON.parse(after[X.file]!).id).toBe(X.id);
        expect(JSON.parse(after[XC]!).schemaId).toBe(X.id);

        if (name === 'rename') {
          expect(part(after, OF_Y)).toEqual(before);
        }

        if (name === 'save') {
          expect(markOf(JSON.parse(after[X.file]!))).toBe('edit');
        }

        expect(without(after, ...OF_Y)).toEqual(without(then, ...OF_Y));
        // the window keeps the copy it had, so its work is still of X
        expect(one.fileOf(X.id)).toBe(X.file);
      },
    );

    it.each<[string, Act]>([
      ['save', SAVE],
      ['rename', RENAME],
      ['contracts', CONTRACTS],
      ['start over', START_OVER],
    ])(
      '%s: another path at every read is io on project.json after one repeat',
      async (name, act) => {
        const w = await world(kind);
        const one = await w.open();
        const isC = name === 'contracts' || name === 'start over';
        let n = 0;
        const again = async (): Promise<void> => {
          const from = (await entryOfX(w))!.file;

          n += 1;
          const to = `schemas/m${n}.json`;

          await w.put(to, await w.get(from));
          await point(w, to);
          one.st.before('readText', 'project.json', 2, again);
        };

        one.st.before('readText', 'project.json', 2, again);
        const r = await act(one);

        expect(r).toMatchObject({ ok: false, error: { code: 'io', path: w.path('project.json') } });

        if (isC) {
          expect(r).toMatchObject({ written: false });
        }

        expect(n).toBe(2);
        expect(reads(one)).toBe(4);
        expect(await w.fileOf(X.id)).toBe('schemas/m2.json');
        // nothing of X was removed
        expect(await filesOfX(w)).toEqual(expect.arrayContaining([X.file, XC, 'schemas/m1.json']));
        expect(one.st.log.filter((c) => c.op === 'remove')).toEqual([]);
        await w.healthy();
      },
    );
  });

  it.each<[string, Act]>([
    ['the contracts are written', CONTRACTS],
    ['the contracts are started over', START_OVER],
  ])(
    'S-54 X was deleted with its contracts after the write, a namesake has x.json: %s',
    async (_label, act) => {
      const w = await world(kind);
      const previous = await w.get(XC);
      const one = await w.open();
      let then: Record<string, string> = {};
      const fired = during(one, 'after the write', XC, async () => {
        const two = await w.open();

        ok(await two.drop(X.id));
        ok(await two.create('x'));
        then = await w.snap();
        expect(then[XC]).toBeUndefined();
      });
      const r = (await act(one)) as { ok: boolean; aside: string | null };

      expect(fired()).toBe(1);
      expect(r).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict' },
        written: false,
      });
      expect(await w.snap()).toEqual(then);

      if (act === START_OVER) {
        expect(await w.inner.readText(r.aside!)).toBe(previous);
      } else {
        expect(r.aside).toBeNull();
      }

      await w.healthy();
    },
  );

  describe('S-57 a rename, the path of X changed hands after its write: the file is as the other program left it', () => {
    const giveToQ = async (w: World) => {
      await carry(w);
      await w.put(X.file, text(schemaOf(Q.id, Q.name, 'work of Q')));
      await w.edit((all) => [...all, { id: Q.id, file: X.file, name: Q.name }]);
    };

    const swap = async (w: World) => {
      await w.swap(X.file, Z.file);
      await w.swap(XC, 'schemas/z.contracts.json');
      await w.edit((all) => all.map((e) => ({ ...e, file: e.id === X.id ? Z.file : X.file })));
    };

    it.each<[string, (w: World) => Promise<void>, string | null]>([
      ['X is in moved.json, x.json is of Q', giveToQ, null],
      ['X and Z are swapped', swap, null],
      [
        'x.json is of Q, moved.json is not there',
        async (w) => {
          await giveToQ(w);
          await w.remove(MOVED);
        },
        'not_found',
      ],
      [
        'x.json is gone, project.json is broken',
        async (w) => {
          await w.remove(X.file);
          await w.put('project.json', '{oops');
        },
        'manifest_unreadable',
      ],
    ])('%s', async (_label, act, code) => {
      const w = await world(kind);
      const one = await w.open();
      let then: Record<string, string> = {};
      const fired = during(one, 'after the write', X.file, async () => {
        expect(JSON.parse(await w.get(X.file)).name).toBe('New');
        await act(w);
        then = await w.snap();
      });

      const r = await RENAME(one);

      expect(fired()).toBe(1);
      const after = await w.snap();

      expect(after[X.file]).toBe(then[X.file]);

      if (code !== null) {
        // nothing at all is written after a refusal, and no file comes back
        expect(r).toMatchObject({ ok: false, error: { code } });
        expect(after).toEqual(then);

        return;
      }

      ok(r as never);
      const file = (await w.fileOf(X.id))!;

      expect(without(after, 'project.json', file)).toEqual(without(then, 'project.json', file));
      expect(JSON.parse(after[file]!)).toEqual({ ...JSON.parse(then[file]!), name: 'New' });
      expect((await entryOfX(w))!.name).toBe('New');

      for (const e of await w.entries()) {
        expect(JSON.parse(after[e.file]!).id).toBe(e.id);
      }

      expect(one.fileOf(X.id)).toBe(file);
      await w.healthy();
    });
  });

  it.each<[string, Act, string | null]>([
    ['save', SAVE, null],
    ['rename', RENAME, 'not_found'],
    ['contracts', CONTRACTS, 'schema_not_found'],
    ['start over', START_OVER, 'schema_not_found'],
  ])(
    'S-58 %s, window 2 deletes X with its files after the write, nobody takes the path',
    async (name, act, code) => {
      const w = await world(kind);
      const one = await w.open();
      const previous = await w.get(XC);
      let then: Record<string, string> = {};
      const fired = during(one, 'after the write', X.file, async () => {
        ok(await (await w.open()).drop(X.id));
        then = await w.snap();
        expect([then[X.file], then[XC]]).toEqual([undefined, undefined]);
      });

      const r = await act(one);

      expect(fired()).toBe(1);
      const after = await w.snap();
      // no entry without its file, whatever the answer is
      const files = (await w.entries()).map((e) => e.file);

      expect(files.filter((file) => after[file] === undefined)).toEqual([]);
      // one repeat: its refusal comes before a second look at project.json
      expect(reads(one)).toBe(code === null ? 4 : 3);

      if (code === null) {
        ok(r as never);
        expect(await entryOfX(w)).toMatchObject({ file: X.file, name: X.name });
        expect(await w.markIn(X.id)).toBe('edit');
        expect(without(after, 'project.json', X.file)).toEqual(without(then, 'project.json'));
        // the contracts of X were deleted with it; the window writes them again under the schema that is back
        ok((await CONTRACTS(one)) as never);
      } else {
        expect(r).toMatchObject({ ok: false, error: { code } });
        expect(after).toEqual(then);

        if (name !== 'rename') {
          expect(r).toMatchObject({ written: false });
        }

        if (name === 'start over') {
          expect(await w.inner.readText((r as unknown as { aside: string }).aside)).toBe(previous);
        }

        // the window still has X: its next save brings the schema back
        ok((await SAVE(one)) as never);
        expect(await w.fileOf(X.id)).toBe(X.file);
      }

      await w.healthy();
    },
  );

  describe('FR-7 the folder schemas/ cannot be listed when a free name is looked for: none is taken blindly', () => {
    const THIRD = text(schemaOf('sch_third', 'third', 'of the third'));
    const OF_Q = text(schemaOf(Q.id, Q.name, 'of Q'));
    const lose = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));
    const giveToQ = async (w: World) => {
      await lose(w);
      await w.put(X.file, OF_Q);
      await w.edit((all) => [...all, { id: Q.id, file: X.file, name: Q.name }]);
    };

    /** x-2.json is of a schema that no entry names: only the listing shows that the name is in use. */
    const withThird = async () => {
      const w = await world(kind);

      await w.put(TWO, THIRD);

      return { w, one: await w.open() };
    };

    const noFolder = (w: World) => ({
      ok: false,
      error: { code: 'io', path: w.path('schemas') },
    });

    it('a save of X, its path was given to Q before: refused, nothing is written', async () => {
      const { w, one } = await withThird();

      await giveToQ(w);
      const before = await w.snap();

      one.st.break('list', 'schemas');
      expect(await SAVE(one)).toMatchObject(noFolder(w));
      expect(await w.snap()).toEqual(before);
      // the folder is read again: the same save takes the next name that is free
      one.st.mend();
      ok((await SAVE(one)) as never);
      expect(await w.fileOf(X.id)).toBe('schemas/x-3.json');
      expect(await w.get(TWO)).toBe(THIRD);
    });

    it.each<[string, (w: World) => Promise<unknown>]>([
      ['its path is given to Q', giveToQ],
      [
        'its entry is lost and its file is of another',
        async (w) => {
          await lose(w);
          await w.put(X.file, OF_Q);
        },
      ],
    ])('a save of X, %s in the middle: refused, all is as the other left it', async (_l, act) => {
      const { w, one } = await withThird();
      let then: Record<string, string> = {};
      const fired = during(one, 'after the write', X.file, async () => {
        await act(w);
        then = await w.snap();
        one.st.break('list', 'schemas');
      });

      expect(await SAVE(one)).toMatchObject(noFolder(w));
      expect(fired()).toBe(1);
      expect(await w.snap()).toEqual(then);
    });

    it('a save of Z: X gets a name of its own id in the list of the window and is not written', async () => {
      const { w, one } = await withThird();

      await giveToQ(w);
      one.st.break('list', 'schemas');
      ok(await one.save(Z.id, 'edit'));
      // SSD-877, G-2: no file is taken blindly, and the file of Q is not kept
      expect(one.fileOf(X.id)).toBe('schemas/x-sch-x.json');
      expect(await w.places()).toEqual([
        [Z.id, Z.file],
        [Q.id, X.file],
      ]);
      expect([await w.get(X.file), await w.get(TWO)]).toEqual([OF_Q, THIRD]);
    });

    it('a new schema, its name is given to Q in the middle: refused, both files are whole', async () => {
      const w = await world(kind, [Z]);

      await w.put(TWO, THIRD);
      const one = await w.open();
      let then: Record<string, string> = {};
      const fired = during(one, 'after the write', X.file, async () => {
        await w.put(X.file, OF_Q);
        await w.edit((all) => [...all, { id: Q.id, file: X.file, name: Q.name }]);
        then = await w.snap();
        one.st.break('list', 'schemas');
      });

      expect(await one.create('x')).toMatchObject(noFolder(w));
      expect(fired()).toBe(1);
      expect(await w.snap()).toEqual(then);
    });
  });

  describe('С-09 the path of the contracts was corrected, a file of a newer format lies there: refused', () => {
    const newerOf = (id: string) => text({ ...contractsOf(id, '/theirs'), formatVersion: 99 });

    it.each(
      [
        ['of X', X.id],
        ['of Z', Z.id],
        ['of a schema that is not in the project', 'sch_gone'],
      ].flatMap(([whose, id]) =>
        (['before the operation', 'in the middle of it'] as const).flatMap((when) => [
          ['written', whose!, when, id!, CONTRACTS] as const,
          ['started over', whose!, when, id!, START_OVER] as const,
        ]),
      ),
    )('the contracts are %s, the file is %s, %s', async (what, _whose, when, id, act) => {
      const w = await world(kind);
      const one = await w.open();
      const previous = await w.get(XC);
      const theirs = newerOf(id);
      const move = async () => {
        await w.put(MOVED, await w.get(X.file));
        await w.put(MOVED_C, theirs);
        await point(w, MOVED);
      };

      const middle = when === 'in the middle of it';
      let then: Record<string, string> = {};

      if (middle) {
        one.st.before('readText', 'project.json', 2, async () => {
          await move();
          then = await w.snap();
        });
      } else {
        await move();
        then = await w.snap();
      }

      const r = (await act(one)) as unknown as { aside: string | null };

      expect(r).toMatchObject({
        ok: false,
        error: { code: 'newer_version', path: w.path(MOVED_C) },
        written: false,
      });
      expect(await w.get(MOVED_C)).toBe(theirs);
      // no copy of that file; the first pass of a start over had made one of the former contracts
      expect(await w.snap()).toEqual(then);

      if (middle && what === 'started over') {
        expect(await w.inner.readText(r.aside!)).toBe(previous);
      } else {
        expect(r.aside).toBeNull();
      }
    });
  });

  it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
    ['saves Z', (one) => one.save(Z.id, 'edit')],
    ['saves X', SAVE],
    ['renames X', RENAME],
  ])(
    'S-55 the contracts path of X is the schema file of Q, the entry of X is gone, the window %s',
    async (_label, act) => {
      const w = await world(kind, [{ ...X, contracts: false }, Z]);
      const one = await w.open();
      const ofQ: RawEntry = { id: Q.id, file: XC, name: Q.name, more: 1 };

      await w.put(XC, text(schemaOf(Q.id, Q.name, 'of Q')));
      await w.edit((all) => [...all.filter((e) => e.id !== X.id), ofQ]);
      const q = await w.get(XC);

      ok((await act(one)) as never);

      expect(await w.fileOf(X.id)).toBe(X.file);
      expect(await w.has(TWO)).toBe(false);
      expect((await w.entries()).find((e) => e.id === Q.id)).toEqual(ofQ);
      expect(await w.get(XC)).toBe(q);

      // the contracts of X still have no place: they are not written into the file of Q
      for (const write of [
        CONTRACTS,
        START_OVER,
        (o: Window) => o.contracts(X.id, '/1', { kind: 'absent' }),
      ]) {
        expect(await write(one)).toMatchObject({
          ok: false,
          error: { code: 'contracts_path_conflict' },
          written: false,
        });
      }

      expect(await w.get(XC)).toBe(q);
      // neither the deletion of X nor a new schema of its name touches the file of Q
      ok(await one.drop(X.id));
      expect(await w.has(X.file)).toBe(false);
      expect(await w.get(XC)).toBe(q);
      const made = ok(await one.create('x'));

      expect(await w.fileOf(made.schema.id)).toBe(TWO);
      expect(await w.get(XC)).toBe(q);
      await w.healthy();
    },
  );
});

describe.each(['disk', 'memory', 'memory that does not tell case'] as const)(
  'S-52 only the case of the path of X was corrected, [%s]',
  (kind) => {
    it.each(
      [
        ['save', X.file, SAVE] as const,
        ['rename', X.file, RENAME] as const,
        ['contracts', XC, CONTRACTS] as const,
        ['start over', XC, START_OVER] as const,
      ].flatMap(([n, f, a]) => WHEN.map((when) => [n, when, f, a] as const)),
    )('%s, %s: the only file of X stays', async (name, when, file, act) => {
      let w: World;

      if (kind !== 'memory that does not tell case') {
        w = await world(kind);
      } else {
        const inner = new CaselessMemory();

        await inner.mkdir('/work');
        w = await makeWorld(inner, '/work', [X, Z]);
      }

      const one = await w.open();
      const caseless = await w.has('schemas/X.JSON');

      if (kind !== 'disk') {
        expect(caseless).toBe(kind !== 'memory');
      }

      const fired = during(one, when, file, async () => {
        // where the disk tells the case, the other program renames the files
        if (!caseless) {
          await w.move(X.file, 'schemas/X.json');
          await w.move(XC, 'schemas/X.contracts.json');
        }

        await point(w, 'schemas/X.json');
      });

      ok((await act(one)) as never);
      expect(fired()).toBe(1);
      expect(await w.fileOf(X.id)).toBe('schemas/X.json');
      expect(one.st.log.filter((c) => c.op === 'remove')).toEqual([]);
      const schema = JSON.parse(await w.get('schemas/X.json'));
      const doc = JSON.parse(await w.get('schemas/X.contracts.json'));

      expect([schema.id, doc.schemaId]).toEqual([X.id, X.id]);

      if (name === 'save') {
        expect(markOf(schema)).toBe('edit');
      }

      if (name === 'rename') {
        expect(schema.name).toBe('New');
      }

      if (name === 'contracts') {
        expect(doc).toEqual(contractsOf(X.id, '/edit'));
      }

      if (name === 'start over') {
        expect(doc.edges).toEqual({});
      }

      await w.healthy();
    });
  },
);

describe('G-53 the contracts file of a path given away, at the moment it is cleaned up', () => {
  const taken = async (w: World) => {
    const two = await w.open();

    ok(await two.drop(X.id));
    ok(await two.create('x'));
  };

  it.each<[string, boolean, (w: World, one: Window) => void]>([
    ['cannot be read', true, (_w, one) => one.st.break('readBytes', XC)],
    ['cannot be removed', true, (_w, one) => one.st.break('remove', XC)],
    [
      'is gone between the read and the removal',
      false,
      (w, one) => one.st.before('remove', XC, 1, () => w.remove(XC)),
    ],
  ])('%s: written %s', async (_label, written, spoil) => {
    const w = await memoryWorld();
    const one = await w.open();

    one.st.before('writeText', XC, 1, () => taken(w));
    spoil(w, one);
    expect(await one.contracts(X.id, '/edit')).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      written,
    });
    expect(await w.has(XC)).toBe(written);
  });
});

describe('G-54 the contracts path of X is of another schema and x.json is not there', () => {
  const ofQ: RawEntry = { id: Q.id, file: XC, name: Q.name };
  const toQ = (w: World) => w.edit((all) => [...all.filter((e) => e.id !== X.id), ofQ]);

  it('a save of X takes a name whose contracts path is free, though Q has no file yet', async () => {
    const w = await memoryWorld([{ ...X, contracts: false }, Z]);
    const one = await w.open();

    await toQ(w);
    await w.remove(X.file);
    ok((await SAVE(one)) as never);
    expect(await w.fileOf(X.id)).toBe(TWO);
    ok((await CONTRACTS(one)) as never);
    expect((await w.entries()).find((e) => e.id === Q.id)).toEqual(ofQ);
    expect(await w.has(XC)).toBe(false);
  });

  it('a save of Z: X stays in the list under a name where its contracts are its own', async () => {
    const w = await memoryWorld([{ ...X, contracts: false }, Z]);
    const one = await w.open();

    await toQ(w);
    await w.put(XC, text(schemaOf(Q.id, Q.name)));
    await w.remove(X.file);
    ok(await one.save(Z.id, 'edit'));
    expect(await w.fileOf(X.id)).toBeUndefined();
    expect(ok(await one.loadContracts(X.id))).toEqual({ kind: 'absent' });
  });

  it.each<[string, Act]>([
    ['written', CONTRACTS],
    ['started over', START_OVER],
  ])(
    'the path was given to Q after the contracts of X were %s: refused, Q is whole',
    async (_label, act) => {
      const w = await memoryWorld();
      const one = await w.open();
      const q = text(schemaOf(Q.id, Q.name, 'of Q'));
      const fired = during(one, 'after the write', XC, async () => {
        await toQ(w);
        await w.put(XC, q);
      });

      expect(await act(one)).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict' },
        written: false,
      });
      expect(fired()).toBe(1);
      expect(await w.get(XC)).toBe(q);
      expect((await w.entries()).map((e) => e.id)).toEqual([Z.id, Q.id]);
      await w.healthy();
    },
  );
});

it('the former file is left alone when another schema is inside by the end of the repeat', async () => {
  const w = await memoryWorld();
  const one = await w.open();
  const q = text(schemaOf(Q.id, Q.name, 'of Q'));

  during(one, 'after the write', X.file, async () => {
    await carry(w);
    await w.put(X.file, q);
    await w.edit((all) => [...all, { id: Q.id, file: X.file, name: Q.name }]);
  });
  ok((await SAVE(one)) as never);
  expect(await w.markIn(X.id)).toBe('edit');
  expect(await w.get(X.file)).toBe(q);
  await w.healthy();
});

describe('G-57 the entry of X is gone by the second read: its file says what follows', () => {
  const lose = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));
  const FOREIGN = text(schemaOf('sch_third', 'third'));
  /** What another program puts into the file of X; undefined leaves the file as the operation wrote it. */
  const BACK: [string, string | undefined][] = [
    ['of X', undefined],
    ['of X in a newer format', text({ ...schemaOf(X.id, 'x', 'theirs'), formatVersion: 99 })],
    ['without an id', text({ formatVersion: 1, name: 'x' })],
    ['not JSON', '{oops'],
    ['one that cannot be read', undefined],
  ];
  const OPS: [string, Act][] = [
    ['save', SAVE],
    ['rename', RENAME],
    ['contracts', CONTRACTS],
    ['start over', START_OVER],
  ];
  /** On the first pass, or on the repeat after `carry` made the path moved.json. */
  const PASS = ['the first pass', 'the repeat'] as const;

  async function losing(pass: (typeof PASS)[number], change: (w: World, file: string) => unknown) {
    const w = await memoryWorld();
    const one = await w.open();
    const file = pass === 'the repeat' ? MOVED : X.file;
    let then: Record<string, string> = {};
    const loss = async () => {
      await lose(w);
      await change(w, file);
      then = await w.snap();
    };

    if (pass === 'the first pass') {
      one.st.before('readText', 'project.json', 2, loss);
    } else {
      one.st.before('readText', 'project.json', 2, () => carry(w));
      one.st.before('readText', 'project.json', 4, loss);
    }

    return { w, one, file, theirs: () => then };
  }

  it.each(
    PASS.flatMap((pass) =>
      BACK.flatMap(([what, content]) =>
        OPS.map(([op, act]) => [op, pass, what, content, act] as const),
      ),
    ),
  )(
    '%s, %s, the file is %s: the entry comes back to it, no more passes',
    async (op, pass, what, content, act) => {
      const { w, one, file, theirs } = await losing(pass, async (world_, at) => {
        if (content !== undefined) {
          await world_.put(at, content);
        }

        if (what === 'one that cannot be read') {
          one.st.break('readBytes', at);
        }
      });

      ok((await act(one)) as never);
      expect(reads(one)).toBe(pass === 'the repeat' ? 4 : 2);
      expect(await w.places()).toEqual([
        [Z.id, Z.file],
        [X.id, file],
      ]);
      expect(one.fileOf(X.id)).toBe(file);
      // the file is left as it was at that moment, whatever is in it
      expect(await w.get(file)).toBe(theirs()[file]);
      const schema = JSON.parse(theirs()[file]!.replace('{oops', '{}'));

      if (what === 'of X' && op === 'save') {
        expect(markOf(schema)).toBe('edit');
      }

      if (what === 'of X' && op === 'rename') {
        expect(schema.name).toBe('New');
      }
    },
  );

  it.each([
    ['save', SAVE, null],
    ['rename', RENAME, 'schema_not_found'],
    ['contracts', CONTRACTS, 'schema_mismatch'],
    ['start over', START_OVER, 'schema_mismatch'],
  ] as const)(
    '%s, the file is of another: one repeat, that file is whole',
    async (op, act, code) => {
      const { w, one, theirs } = await losing('the first pass', (world_, at) =>
        world_.put(at, FOREIGN),
      );
      const r = await act(one);

      expect(await w.get(X.file)).toBe(FOREIGN);
      expect(reads(one)).toBe(code === null ? 4 : 3);

      if (code === null) {
        ok(r as never);
        expect(await w.fileOf(X.id)).toBe(TWO);
        expect(await w.markIn(X.id)).toBe('edit');
      } else {
        expect(r).toMatchObject({ ok: false, error: { code } });

        // SSD-864: what was written lies at the path, whatever became of the schema file
        if (op !== 'rename') {
          expect(r).toMatchObject({ written: true });
        }

        expect(await w.snap()).toEqual(theirs());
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
      const { w, one, theirs } = await losing('the repeat', (world_, at) =>
        what === 'gone' ? world_.remove(at) : world_.put(at, FOREIGN),
      );
      const r = await act(one);

      expect(r).toMatchObject({ ok: false, error: { code: 'io', path: w.path('project.json') } });

      if (op === 'contracts' || op === 'start over') {
        expect(r).toMatchObject({ written: true });
      }

      expect(reads(one)).toBe(4);
      expect(await w.snap()).toEqual(theirs());
    },
  );

  it.each(PASS.flatMap((pass) => OPS.map(([op, act]) => [op, pass, act] as const)))(
    '%s, %s, the path is given to Q with the entry gone: no pass more, Q is whole (FR-16)',
    async (op, pass, act) => {
      const { w, one, file } = await losing(pass, async (world_, at) => {
        await world_.put(at, text(schemaOf(Q.id, Q.name, 'of Q')));
        await world_.edit((all) => [...all, { id: Q.id, file: at, name: Q.name }]);
      });
      const r = await act(one);

      expect(reads(one)).toBe(pass === 'the repeat' ? 4 : 2);
      expect(await w.get(file)).toBe(text(schemaOf(Q.id, Q.name, 'of Q')));
      expect((await w.entries()).find((e) => e.id === Q.id)).toEqual({
        id: Q.id,
        file,
        name: Q.name,
      });

      if (op === 'save') {
        ok(r as never);
        expect(await w.markIn(X.id)).toBe('edit');
      } else {
        const code = op === 'rename' ? 'schema_not_found' : 'contracts_path_conflict';

        expect(r).toMatchObject({ ok: false, error: { code } });

        if (op !== 'rename') {
          expect(r).toMatchObject({ written: false });
        }

        expect(await entryOfX(w)).toBeUndefined();
      }

      await w.healthy();
    },
  );

  it.each([
    // SSD-798, G-26: written once more beside the schema that is gone, and the answer says so
    ['written', CONTRACTS, '/edit', { ok: true, lost: true, value: { aside: null } }],
    [
      'started over',
      START_OVER,
      undefined,
      { ok: false, error: { code: 'schema_not_found', schemaLost: true }, written: true },
    ],
  ] as const)(
    'the contracts are %s and lie there, the schema file is gone: they stay, the entry does not come back',
    async (_label, act, path, answer) => {
      const { w, one, theirs } = await losing('the first pass', (world_, at) => world_.remove(at));

      expect(await act(one)).toMatchObject(answer);
      expect(await w.snap()).toEqual(theirs());
      const doc = JSON.parse(await w.get(XC));

      expect([doc.schemaId, doc.edges.e_1?.[0].path]).toEqual([X.id, path]);
      expect(await entryOfX(w)).toBeUndefined();
    },
  );

  it.each<[string, Act]>([
    ['save', SAVE],
    ['contracts', CONTRACTS],
  ])('%s, the entry was gone at the first read and comes back: one pass', async (_op, act) => {
    const w = await memoryWorld();
    const one = await w.open();

    await lose(w);
    ok((await act(one)) as never);
    expect(reads(one)).toBe(2);
    expect(await w.fileOf(X.id)).toBe(X.file);
  });
});

describe('FR-21 what the rollback of a rename finds in the file', () => {
  it('X was copied to moved.json and repointed: the former file goes after the repeat, not before', async () => {
    const w = await memoryWorld();
    const one = await w.open();

    during(one, 'after the write', X.file, async () => {
      await w.put(MOVED, await w.get(X.file));
      await point(w, MOVED);
    });
    let left: string | undefined;

    one.st.before('writeText', MOVED, 1, async () => {
      left = await w.get(X.file);
    });
    ok((await RENAME(one)) as never);
    // it was put back to what it was before the rename
    expect(left).toBe(text(schemaOf(X.id, 'x')));
    expect(await w.has(X.file)).toBe(false);
    expect((await entryOfX(w))!.file).toBe(MOVED);
    await w.healthy();
  });

  it.each<[string, string | null]>([
    ['is of another schema', text(schemaOf(Q.id, Q.name, 'of Q'))],
    ['is of X in a newer format', text({ ...schemaOf(X.id, 'x', 'theirs'), formatVersion: 99 })],
    ['has no id', text({ formatVersion: 1, name: 'x' })],
    ['is not JSON', '{oops'],
    ['is gone', null],
  ])('project.json is not written, the file %s by then: it is left so', async (_label, there) => {
    const w = await memoryWorld();
    const one = await w.open();

    one.st.break('writeText', 'project.json');
    let then: Record<string, string> = {};

    during(one, 'after the write', X.file, async () => {
      await (there === null ? w.remove(X.file) : w.put(X.file, there));
      then = await w.snap();
    });
    expect(await RENAME(one)).toMatchObject({
      ok: false,
      error: { code: 'io', path: w.path('project.json') },
    });
    expect(await w.snap()).toEqual(then);
  });

  it('the file cannot be read by then: the error of project.json is told, the next save makes the names agree', async () => {
    const w = await memoryWorld();
    const one = await w.open();

    one.st.break('writeText', 'project.json');
    during(one, 'after the write', X.file, async () => one.st.break('readBytes', X.file));
    expect(await RENAME(one)).toMatchObject({
      ok: false,
      error: { code: 'io', path: w.path('project.json') },
    });
    expect(one.st.log.filter((c) => c.op === 'writeBytes')).toEqual([]);
    expect(JSON.parse(await w.get(X.file)).name).toBe('New');
    one.st.mend();
    ok((await SAVE(one)) as never);
    expect([(await entryOfX(w))!.name, JSON.parse(await w.get(X.file)).name]).toEqual(['x', 'x']);
  });
});
