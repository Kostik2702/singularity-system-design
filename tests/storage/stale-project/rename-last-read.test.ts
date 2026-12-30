// The entry of X is gone and another program puts something else at x.json between two readings of it, «right after
// reading number n»: the same instant however often the code reads. See docs/code/testing.md,
// "tests/storage/stale-project".
import { afterEach, describe, expect, it } from 'vitest';
import { renameSchema } from '@/storage/projects';
import { KINDS, cleanup, shop } from '@tests/storage/other-branch/support';
import type { Kind } from '@tests/storage/other-branch/support';
import { SCHEMA_D, SCHEMA_X, SCHEMA_Z, at, contractsOf, schemaOf, toJsonText } from './support';
import type { Seed, Tap, World } from './support';

afterEach(cleanup);

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';

function drop(world: World, ...gone: Seed[]) {
  return world.edit((all) => all.filter((entry) => !gone.some((one) => one.id === entry.id)));
}

function yOf(more: object = {}) {
  return toJsonText({ ...schemaOf('sch_y', 'y'), ...more });
}

/** `put` leaves the file as told; null erases it. */
const CONTENT: Record<string, () => string | null> = {
  'Y without an entry': () => yOf(),
  'Y with a BOM': () => `\uFEFF${yOf()}`,
  'Y of a newer version': () => yOf({ formatVersion: 999 }),
  nothing: () => null,
  'a sheet without an id': () => toJsonText({ formatVersion: 1, nodes: [], edges: [] }),
  'a text that is no JSON': () => '<<<<<<< HEAD\n{"form',
  'an empty file': () => '',
  'X of a newer version': () =>
    toJsonText({ ...schemaOf(SCHEMA_X.id, SCHEMA_X.name), formatVersion: 999 }),
};

interface Reading {
  file: string;
  nth: number;
}

/** After the first reading: right before the second, when project.json was looked at. */
function afterRead(storage: Tap, { file, nth }: Reading, act: () => Promise<unknown>) {
  let left = nth;

  if (nth === 1) {
    storage.before({ op: 'readBytes', ends: file, nth: 2 }, async () => {
      left = 0;
      await act();
    });

    return () => left <= 0;
  }

  const read = storage.readBytes.bind(storage);

  storage.readBytes = async (path) => {
    const bytes = await read(path);

    if (path.endsWith(file)) {
      left -= 1;

      if (left === 0) {
        await act();
      }
    }

    return bytes;
  };

  return () => left <= 0;
}

function writes(storage: Tap) {
  return storage.log.filter((call) => /^(write|remove)/.test(call.op));
}

interface Renaming {
  nth: number;
  act: (world: World, storage: Tap) => Promise<unknown>;
  before?: (world: World) => Promise<unknown>;
}

interface Subject {
  file?: string;
  who?: Seed;
}

/** The entry of X is gone; `act` runs after the reading `nth` of `file` while X is renamed. */
async function rename(
  kind: Kind,
  { nth, act, before = (world: World) => drop(world, SCHEMA_X) }: Renaming,
  { file = 'schemas/x.json', who = SCHEMA_X }: Subject = {},
) {
  const world = await shop(kind, [SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
  const { storage, project } = await world.open();

  await before(world);
  let lay: Record<string, string> = {};
  const fired = afterRead(storage, { file, nth }, async () => {
    await act(world, storage);
    lay = await world.snap();
  });
  const result = await renameSchema(
    { adapter: storage, project },
    { schemaId: who.id, name: 'New' },
    at,
  );

  expect(fired()).toBe(true);

  return { w: world, storage, result, lay, now: await world.snap() };
}

function errorOf(result: { ok: boolean }) {
  return result.ok
    ? expect.fail('the rename passed')
    : (result as unknown as { error: object }).error;
}

describe.each(KINDS)('S-3 the file is judged by the last reading (%s)', (kind) => {
  it.each([1, 2])('Y with its entry comes after the reading %i: untouched', async (nth) => {
    const { result, lay, now, storage } = await rename(kind, {
      nth,
      act: async (world) => {
        await world.put(SCHEMA_X.file, yOf());
        await world.put(CONTRACTS_PATH_X, toJsonText(contractsOf('sch_y')));
        await world.edit((all) => [...all, { id: 'sch_y', file: SCHEMA_X.file, name: 'y' }]);
      },
    });

    expect(now).toEqual(lay);
    expect(errorOf(result)).toMatchObject({
      code: 'schema_not_found',
      isRemoved: true,
      gone: [SCHEMA_X.id],
    });
    expect(writes(storage)).toEqual([]);
  });

  for (const { nth, what, code, isLost } of [
    { nth: 1, what: 'Y without an entry', code: 'schema_not_found', isLost: true },
    { nth: 2, what: 'Y without an entry', code: 'schema_not_found', isLost: true },
    { nth: 2, what: 'Y with a BOM', code: 'schema_not_found', isLost: true },
    { nth: 2, what: 'Y of a newer version', code: 'schema_not_found', isLost: true },
    { nth: 2, what: 'nothing', code: 'not_found', isLost: true },
    { nth: 2, what: 'a sheet without an id', code: 'corrupt', isLost: false },
    { nth: 2, what: 'a text that is no JSON', code: 'corrupt', isLost: false },
    { nth: 2, what: 'an empty file', code: 'corrupt', isLost: false },
    { nth: 2, what: 'X of a newer version', code: 'newer_version', isLost: false },
  ]) {
    it(`after the reading ${nth} lies ${what}: ${code}, X is lost: ${isLost}`, async () => {
      const { result, lay, now, storage } = await rename(kind, {
        nth,
        act: async (world) => {
          const content = CONTENT[what]!();

          if (content === null) {
            await world.remove(SCHEMA_X.file);
          } else {
            await world.put(SCHEMA_X.file, content);
          }
        },
      });

      expect(now).toEqual(lay);
      const error = errorOf(result);

      expect(error).toMatchObject({ code });

      if (isLost) {
        expect(error).toMatchObject({ isRemoved: true, gone: [SCHEMA_X.id] });
      } else {
        expect(error).not.toHaveProperty('isRemoved');
      }

      expect(writes(storage)).toEqual([]);
    });
  }

  it('after the reading 2 the file cannot be read: `io`, nothing is written', async () => {
    const { result, lay, now, storage } = await rename(kind, {
      nth: 2,
      act: async (_, tap) => tap.break('readBytes', 'schemas/x.json'),
    });

    expect(now).toEqual(lay);
    expect(errorOf(result)).toMatchObject({ code: 'io' });
    expect(errorOf(result)).not.toHaveProperty('isRemoved');
    expect(writes(storage)).toEqual([]);
  });

  it('another sheet of X itself comes after the reading 2: it is that one that gets the name', async () => {
    const { result, now } = await rename(kind, {
      nth: 2,
      act: (world) =>
        world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_X.id, SCHEMA_X.name, 'theirs'))),
    });

    expect(result.ok).toBe(true);
    const sheet = JSON.parse(now[SCHEMA_X.file]!) as { name: string; nodes: { id: string }[] };

    expect(sheet.name).toBe('New');
    expect(sheet.nodes.map((node) => node.id)).toContain('n_mark');
  });
});

describe.each(KINDS)('S-4 not X alone is lost (%s)', (kind) => {
  it('X, Z and D are, Y comes while z.json is looked for: untouched, all three are named', async () => {
    const world = await shop(kind, [SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const { storage, project } = await world.open();

    await drop(world, SCHEMA_X, SCHEMA_Z, SCHEMA_D);

    for (const file of [SCHEMA_Z.file, SCHEMA_D.file]) {
      await world.remove(file);
    }

    let lay: Record<string, string> = {};

    storage.before({ op: 'readBytes', ends: SCHEMA_Z.file, nth: 1 }, async () => {
      await world.put(SCHEMA_X.file, yOf());
      await world.edit((all) => [...all, { id: 'sch_y', file: SCHEMA_X.file, name: 'y' }]);
      lay = await world.snap();
    });
    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: SCHEMA_X.id, name: 'New' },
      at,
    );

    expect(lay[SCHEMA_X.file]).toBeDefined();
    expect(await world.snap()).toEqual(lay);
    const error = errorOf(result) as { gone: string[] };

    expect(error).toMatchObject({ code: 'schema_not_found', isRemoved: true });
    expect([...error.gone].sort()).toEqual([SCHEMA_D.id, SCHEMA_X.id, SCHEMA_Z.id]);
    expect(writes(storage)).toEqual([]);
  });
  it('Z is, X stays: Y comes after the reading 2 of z.json: untouched, Z alone is named', async () => {
    const { result, lay, now, storage } = await rename(
      kind,
      {
        nth: 2,
        act: (world) => world.put(SCHEMA_Z.file, yOf()),
        before: (world) => drop(world, SCHEMA_Z),
      },
      { file: SCHEMA_Z.file, who: SCHEMA_Z },
    );

    expect(now).toEqual(lay);
    expect(errorOf(result)).toMatchObject({ code: 'schema_not_found', gone: [SCHEMA_Z.id] });
    expect(writes(storage)).toEqual([]);
  });
});

describe('S-9 the calls of a rename (NFR-1)', () => {
  const calls = async (isLost: boolean) => {
    const world = await shop('memory', [SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
    const { storage, project } = await world.open();

    if (isLost) {
      await drop(world, SCHEMA_X);
    }

    expect(
      (
        await renameSchema(
          { adapter: storage, project },
          { schemaId: SCHEMA_X.id, name: 'New' },
          at,
        )
      ).ok,
    ).toBe(true);

    return storage.log.map((call) => `${call.op} ${call.path.slice(world.dir.length + 1)}`);
  };

  const [read, write] = ['readBytes schemas/x.json', 'writeText schemas/x.json'];
  const [look, put] = ['readText project.json', 'writeText project.json'];

  it('the entry is there: as before the ticket', async () => {
    expect(await calls(false)).toEqual([read, look, write, look, put]);
  });
  it('the entry is gone: one reading of x.json more, and nothing else', async () => {
    // before the ticket: read, look, read (whether X is lost), write, look, put
    expect(await calls(true)).toEqual([read, look, read, read, write, look, put]);
  });
});
