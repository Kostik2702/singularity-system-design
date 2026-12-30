// @vitest-environment node
// Another program changes the shared file or project.json before every storage call: no entry is left out on an earlier
// read, no sheet is lost. Where that fails, between the last look and the write, is typed by hand.
import { afterEach, describe, expect, it } from 'vitest';
import { contractsOf, ok, toJsonText } from '@tests/storage/stale-project/support';
import type { Op, Seed, Window, World } from '@tests/storage/stale-project/support';
import type { WindowAct } from '@tests/storage/stale-project/edits';
import { backupCopies } from '@tests/storage/stale-project/observe';
import {
  KINDS,
  PLACE,
  SHARED,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  broken,
  bytesAt,
  changedOf,
  cleanup,
  entryOf,
  ids,
  latin,
  onePathEach,
  openedBefore,
  put,
  putContracts,
  createSeed,
  setEntries,
  sheet,
} from './support';

afterEach(cleanup);

function secondRead(one: Window, run: () => Promise<void>) {
  one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, run);
}

const TWO = 'schemas/x-2.json';

describe('S-14 the owner changes between the two reads of one save of Y', () => {
  interface OwnerChange {
    first: Seed;
    then: Seed;
    file: string;
    left: string[];
  }

  it.each<[string, OwnerChange]>([
    [
      'Y, then X',
      { first: SCHEMA_Y, then: SCHEMA_X, file: TWO, left: [SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_Y.id] },
    ],
    [
      'X, then Y',
      { first: SCHEMA_X, then: SCHEMA_Y, file: SHARED, left: [SCHEMA_Z.id, SCHEMA_Y.id] },
    ],
  ])('%s', async (_, { first, then, file, left }) => {
    const world = await broken();
    const one = await world.open();

    await put(world, first);
    secondRead(one, () => put(world, then));
    ok(await one.save(SCHEMA_Y.id, 'edit'));
    expect(await ids(world)).toEqual(left);
    expect(await world.fileOf(SCHEMA_Y.id)).toBe(file);
    expect(await world.markIn(SCHEMA_Y.id)).toBe('edit');

    if (then === SCHEMA_X) {
      expect(await world.get(SHARED)).toBe(sheet(SCHEMA_X));
    } else {
      expect(await world.has(TWO)).toBe(false);
    }

    await onePathEach(world);
    await world.healthy();
  });
});

describe('S-15 the owner is there at the first read and gone at the second', () => {
  interface OwnerGone {
    act: WindowAct;
    isMarked: boolean;
    files: string[];
  }

  it.each<[string, OwnerGone]>([
    [
      'save Z',
      { act: (one) => one.save(SCHEMA_Z.id, 'edit'), isMarked: true, files: [SCHEMA_Z.file] },
    ],
    ['rename Z', { act: (one) => one.rename(SCHEMA_Z.id, 'New'), isMarked: false, files: [] }],
    ['create N', { act: (one) => one.create('N'), isMarked: false, files: ['schemas/n.json'] }],
  ])('%s', async (_, { act, isMarked, files }) => {
    const world = await broken();
    const one = await world.open();
    const before = await world.snap();

    secondRead(one, () => put(world, null));
    const answer = await act(one);

    expect(answer).toMatchObject({ ok: false, error: { code: 'manifest_unreadable' } });
    expect('isSchemaWritten' in (answer as unknown as { error: object }).error).toBe(isMarked);
    expect(changedOf(before, await world.snap())).toEqual([...files, SHARED].sort());

    if (isMarked) {
      expect(await world.get(SCHEMA_Z.file)).toContain('"edit"');
    }

    await put(world, SCHEMA_Y);
    ok((await act(one)) as never);
    await onePathEach(world);
    expect((await ids(world)).slice(0, 2)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
    await world.healthy();
  });
});

describe('S-16 a window from before the damage holds the schema that is left out', () => {
  interface HeldBefore {
    inside: Seed;
    held: Seed;
    left: string[];
  }

  it.each<[string, HeldBefore]>([
    [
      'Y is in the file, X in the window',
      { inside: SCHEMA_Y, held: SCHEMA_X, left: [SCHEMA_Z.id, SCHEMA_Y.id, SCHEMA_X.id] },
    ],
    [
      'X is in the file, Y in the window',
      { inside: SCHEMA_X, held: SCHEMA_Y, left: [SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_Y.id] },
    ],
  ])('%s: its edits are saved as a schema of their own', async (_, { inside, held, left }) => {
    const { world, one } = await openedBefore(held, inside);
    const answer = await one.save(held.id, 'edit');

    expect(answer).toMatchObject({ ok: true, isLost: true });
    expect(await ids(world)).toEqual(left);
    expect(await world.fileOf(held.id)).toBe(TWO);
    expect(await world.get(SHARED)).toBe(sheet(inside));
    expect(await world.markIn(held.id)).toBe('edit');
    await world.healthy();
  });

  it.each<[string, WindowAct, object]>([
    ['rename X', (one) => one.rename(SCHEMA_X.id, 'New'), { code: 'schema_not_found' }],
    [
      'write contracts of X',
      (one) => one.contracts(SCHEMA_X.id, '/n'),
      { code: 'contracts_path_conflict', isSchemaLost: true },
    ],
    [
      'start over X',
      (one) => one.startOver(SCHEMA_X.id),
      { code: 'contracts_path_conflict', isSchemaLost: true },
    ],
  ])('%s: refused, every file whole', async (_, act, error) => {
    const { world, one } = await openedBefore(SCHEMA_X, SCHEMA_Y);

    await putContracts(world, SCHEMA_Y);
    const before = await world.snap();

    expect(await act(one)).toMatchObject({ ok: false, error });
    expect(await world.snap()).toEqual(before);
    expect(await backupCopies(world)).toEqual([]);
  });

  it('delete X: its entry goes, the files of Y stay', async () => {
    const { world, one } = await openedBefore(SCHEMA_X, SCHEMA_Y);

    await putContracts(world, SCHEMA_Y);
    const before = await world.snap();

    ok(await one.drop(SCHEMA_X.id));
    expect(await ids(world)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
    expect(changedOf(before, await world.snap())).toEqual(['project.json']);
    await world.healthy();
  });
});

it('S-27 the entry of X comes while the project is open: a save of Z puts project.json right', async () => {
  const world = await broken({ entries: [SCHEMA_Z, SCHEMA_Y] });
  const one = await world.open();
  const textY = await bytesAt(world, SHARED);

  await setEntries(world, [SCHEMA_Z, SCHEMA_Y, SCHEMA_X]);
  ok(await one.save(SCHEMA_Z.id, 'edit'));
  expect(await ids(world)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
  expect(await bytesAt(world, SHARED)).toBe(textY);
  expect(await world.markIn(SCHEMA_Z.id)).toBe('edit');
});

describe('S-19 another project in the folder, with a shared file of its own', () => {
  it.each([
    ['with an owner', true],
    ['gone', false],
  ])('the shared file is %s: project_mismatch, no sheet is read', async (_, isThere) => {
    const world = await broken();

    await putContracts(world, SCHEMA_Y);
    const one = await world.open();

    await world.put(
      'project.json',
      toJsonText({
        ...(await world.raw()),
        id: 'prj_2',
        schemas: [entryOf(SCHEMA_X), entryOf(SCHEMA_Y)],
      }),
    );

    if (!isThere) {
      await put(world, null);
    }

    const before = await world.snap();

    one.storage.log = [];
    const acts: WindowAct[] = [
      (it) => it.save(SCHEMA_Y.id, 'edit'),
      (it) => it.create('N'),
      (it) => it.contracts(SCHEMA_Y.id, '/n'),
      (it) => it.startOver(SCHEMA_Y.id),
      (it) => it.drop(SCHEMA_Y.id),
    ];

    for (const act of acts) {
      expect(await act(one)).toMatchObject({ ok: false, error: { code: 'project_mismatch' } });
    }

    expect(one.storage.log.filter((call) => call.path.includes('/schemas'))).toEqual([]);
    // a rename reads its own sheet first, as in a sound project
    expect(await one.rename(SCHEMA_Y.id, 'New')).toMatchObject({
      error: { code: 'project_mismatch' },
    });
    expect(await world.snap()).toEqual(before);
  });
});

const SCHEMA_W = createSeed('sch_w', 'W');
const OPS: Op[] = [
  'readText',
  'readBytes',
  'writeText',
  'writeBytes',
  'exists',
  'list',
  'mkdir',
  'remove',
];

interface Pass {
  act: WindowAct;
  change: (at: World) => Promise<void>;
  count: number;
}

/** Runs `act` with `change` made right before the `count`th call (0: never); gives the calls. */
async function pass(world: World, { act, change, count }: Pass) {
  const one = await world.open();
  const calls: string[] = [];

  for (const op of OPS) {
    const own = one.storage[op].bind(one.storage) as (...args: unknown[]) => Promise<unknown>;

    (one.storage as unknown as Record<string, unknown>)[op] = async (...args: unknown[]) => {
      calls.push(`${op} ${String(args[0]).slice(world.dir.length + 1)}`);

      if (calls.length === count) {
        await change(world);
      }

      return own(...args);
    };
  }

  const answer = await act(one);

  return { calls, answer };
}

const JSON_READ = 'readText project.json';
const JSON_WRITE = 'writeText project.json';

/** `destroyed`: the calls right before which a sheet of X put into the shared file is lost. */
const SWEEPS: Record<string, { act: WindowAct; destroyed: string[] }> = {
  'save Y': { act: (one) => one.save(SCHEMA_Y.id, 'edit'), destroyed: [`writeText ${SHARED}`] },
  'save Z': { act: (one) => one.save(SCHEMA_Z.id, 'edit'), destroyed: [] },
  'rename Y': { act: (one) => one.rename(SCHEMA_Y.id, 'New'), destroyed: [`writeText ${SHARED}`] },
  'rename Z': { act: (one) => one.rename(SCHEMA_Z.id, 'New'), destroyed: [] },
  'write contracts of Y': { act: (one) => one.contracts(SCHEMA_Y.id, '/n'), destroyed: [] },
  'start over Y': { act: (one) => one.startOver(SCHEMA_Y.id), destroyed: [] },
  'create N': { act: (one) => one.create('N'), destroyed: [] },
  'delete Z': { act: (one) => one.drop(SCHEMA_Z.id), destroyed: [] },
  // the risk the ticket names: X comes after the last look at the shared file and before the removal of it
  'delete Y': {
    act: (one) => one.drop(SCHEMA_Y.id),
    destroyed: [
      'writeText project.json',
      `readBytes ${SHARED}`,
      `readBytes ${PLACE}`,
      `remove ${SHARED}`,
    ],
  },
};

function numbered(calls: string[]): string[] {
  return calls.map((call, i) => `${i + 1} ${call}`);
}

describe.each(KINDS)('[%s] before every call', (kind) => {
  it.each(Object.keys(SWEEPS))('%s: the shared file becomes that of X', async (label) => {
    const { act, destroyed } = SWEEPS[label]!;
    const createWorld = async () => {
      const world = await broken({ kind });

      await putContracts(world, SCHEMA_Y);

      return world;
    };

    const { calls: all } = await pass(await createWorld(), {
      act,
      change: async () => {},
      count: 0,
    });
    const [lost, out]: [string[], string[]] = [[], []];

    for (let index = 1; index <= all.length; index += 1) {
      const world = await createWorld();
      const was = await world.get('project.json');
      const { calls } = await pass(world, { act, change: (at) => put(at, SCHEMA_X), count: index });
      const at = calls[index - 1]!;
      const files = Object.values(await world.snap());

      if (!files.includes(latin(sheet(SCHEMA_X)))) {
        lost.push(at);
      }

      const entries = await world.entries();

      if (!entries.some((entry) => entry.id === SCHEMA_X.id && entry.file === SHARED)) {
        out.push(`${index} ${at}`);
      }

      // refused: project.json is as it was; written: never with two entries of one file
      const now = await world.get('project.json');

      if (now !== was) {
        await onePathEach(world);
      }

      // whatever the moment, the contracts of Y are somewhere, unless Y was deleted or they were written anew
      if (label !== 'delete Y' && !label.startsWith('write')) {
        expect(files, at).toContain(latin(toJsonText(contractsOf(SCHEMA_Y.id))));
      }
    }

    expect(lost).toEqual(destroyed);
    // the last look at the shared file comes right before the write: the entry of X goes only when the change is later,
    // or when the sheet of X itself was written over
    const last = all.lastIndexOf(JSON_WRITE);

    expect(all.slice(last - 2, last + 1)).toEqual([JSON_READ, `readBytes ${SHARED}`, JSON_WRITE]);
    const over = all.indexOf(`writeText ${SHARED}`);

    expect(out).toEqual(numbered(all).filter((_, i) => i >= last || i === over));
  });

  it.each(Object.keys(SWEEPS))('%s: project.json gets another entry, W', async (label) => {
    const { act } = SWEEPS[label]!;
    const change = async (world: World) => {
      const now = await world.entries();

      await world.put(SCHEMA_W.file, sheet(SCHEMA_W));
      await world.edit(() => [...now, entryOf(SCHEMA_W)] as never);
    };

    const { calls: all } = await pass(await broken({ kind }), {
      act,
      change: async () => {},
      count: 0,
    });
    const out: string[] = [];

    for (let index = 1; index <= all.length; index += 1) {
      const world = await broken({ kind });
      const { calls, answer } = await pass(world, { act, change, count: index });

      expect(answer.ok, calls[index - 1]).toBe(true);

      const listed = await ids(world);

      if (!listed.includes(SCHEMA_W.id)) {
        out.push(`${index} ${calls[index - 1]}`);
      }

      expect(await world.get(SCHEMA_W.file)).toBe(sheet(SCHEMA_W));
      await world.healthy();
    }

    // between the last read of project.json and its write there is one look at the shared file and nothing else
    const last = all.lastIndexOf(JSON_WRITE);

    expect(out).toEqual(numbered(all).slice(last - 1, last + 1));
  });

  it('nothing on the disk goes while project.json is not written: every write of it fails', async () => {
    for (const label of Object.keys(SWEEPS)) {
      const world = await broken({ kind });

      await putContracts(world, SCHEMA_Y);
      const manifest = await world.get('project.json');
      const one = await world.open();

      one.storage.break('writeText', 'project.json');
      expect((await SWEEPS[label]!.act(one)).ok, label).toBe(false);
      expect(await world.get('project.json'), label).toBe(manifest);
      expect(JSON.parse(await world.get(SHARED)), label).toMatchObject({ id: SCHEMA_Y.id });
      expect(await world.has(PLACE), label).toBe(true);
    }
  });
});
