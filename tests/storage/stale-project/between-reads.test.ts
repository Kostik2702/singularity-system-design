// @vitest-environment node
// Another writer gets in between the two reads of project.json of one operation; also what comes back in between, or a
// project.json gone or broken by the second read.
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_A,
  OF_Y,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  memoryWorld,
  ok,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { Window, World } from './support';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const TWO = 'schemas/x-2.json';

type When = 'before the write' | 'after the write';
const WHEN: When[] = ['before the write', 'after the write'];

interface Moment {
  when: When;
  file: string;
}

/**
 * Runs `act` inside the next operation of the window, once project.json was read: right before or after its write of
 * `file`.
 */
function during(one: Window, { when, file }: Moment, act: () => Promise<unknown>): () => boolean {
  let hasFired = false;
  const run = async (): Promise<void> => {
    await act();
    hasFired = true;
  };

  if (when === 'before the write') {
    one.storage.before({ op: 'writeText', ends: file, nth: 1 }, run);
  } else {
    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, run);
  }

  return () => hasFired;
}

/** Window 2 deletes X and makes Y, which takes x.json; Y has contracts. Everything through the application. */
async function takeOver(world: World, box: { idY: string; two?: Window; manifest: string }) {
  const two = await world.open();

  ok(await two.drop(SCHEMA_X.id));
  box.idY = ok(await two.create('x')).schema.id;
  box.two = two;
  box.manifest = await world.get('project.json');
}

function boxOf(): { idY: string; two?: Window; manifest: string } {
  return { idY: '', manifest: '' };
}

async function yIsWritable(world: World, box: { idY: string; two?: Window }) {
  ok(await box.two!.save(box.idY, 'of Y'));
  expect(await world.fileOf(box.idY)).toBe(SCHEMA_X.file);
  expect(markOf(JSON.parse(await world.get(SCHEMA_X.file)))).toBe('of Y');
  expect(await world.markIn(box.idY)).toBe('of Y');
}

it.each(['W', 'Y'])(
  'S-24 two windows create a schema of one name at once, the id of %s is in x.json',
  async (inside) => {
    const world = await memoryWorld([SCHEMA_Z]);
    const one = await world.open();
    const idY = 'sch_y';
    const fired = during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
      expect(await world.has(SCHEMA_X.file)).toBe(true);

      if (inside === 'Y') {
        await world.put(SCHEMA_X.file, toJsonText(schemaOf(idY, 'x')));
      }

      await world.edit((all) => [...all, { id: idY, file: SCHEMA_X.file, name: 'x' }]);
    });

    const made = ok(await one.create('x'));

    expect(fired()).toBe(true);
    expect(await world.places()).toEqual([
      [SCHEMA_Z.id, SCHEMA_Z.file],
      [idY, SCHEMA_X.file],
      [made.schema.id, TWO],
    ]);
    expect(await world.has(SCHEMA_X.file)).toBe(inside === 'Y');

    if (inside === 'Y') {
      expect(JSON.parse(await world.get(SCHEMA_X.file)).id).toBe(idY);
    }

    const two = await world.open();

    ok(await two.save(idY, 'of Y'));
    await world.healthy();
    expect(await world.markIn(idY)).toBe('of Y');
    expect(JSON.parse(await world.get(TWO)).id).toBe(made.schema.id);
  },
);

it.each(WHEN)('S-40 the path of X is taken %s of a save: X moves to a free name', async (when) => {
  const world = await memoryWorld();
  const one = await world.open();
  const box = boxOf();
  const fired = during(one, { when, file: SCHEMA_X.file }, () => takeOver(world, box));

  ok(await one.save(SCHEMA_X.id, 'edit'));

  expect(fired()).toBe(true);
  expect(new Map(await world.places())).toEqual(
    new Map([
      [SCHEMA_Z.id, SCHEMA_Z.file],
      [box.idY, SCHEMA_X.file],
      [SCHEMA_X.id, TWO],
    ]),
  );
  expect(await world.has(SCHEMA_X.file)).toBe(when === 'after the write');

  if (when === 'after the write') {
    expect(JSON.parse(await world.get(SCHEMA_X.file)).id).toBe(box.idY);
  }

  expect(markOf(JSON.parse(await world.get(TWO)))).toBe('edit');
  await yIsWritable(world, box);
  await world.healthy();
  expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
});

it.each(WHEN)('S-41 the path of X is taken %s of a rename: refused', async (when) => {
  const world = await memoryWorld();
  const one = await world.open();
  const box = boxOf();
  const fired = during(one, { when, file: SCHEMA_X.file }, () => takeOver(world, box));

  expect(await one.rename(SCHEMA_X.id, 'Brand new')).toMatchObject({
    ok: false,
    error: { code: 'schema_not_found' },
  });

  expect(fired()).toBe(true);
  expect(await world.get('project.json')).toBe(box.manifest);
  expect(await world.has(SCHEMA_X.file)).toBe(when === 'after the write');

  if (when === 'after the write') {
    expect(JSON.parse(await world.get(SCHEMA_X.file)).id).toBe(box.idY);
  }

  expect(
    Object.values(await world.snap()).filter((content) => content.includes('Brand new')),
  ).toEqual([]);
  expect(await world.has(TWO)).toBe(false);
  await yIsWritable(world, box);
  await world.healthy();
});

describe('S-42 the path of X is taken in the middle of a write of its contracts', () => {
  const acts: [string, (one: Window) => Promise<unknown>][] = [
    ['written', (one) => one.contracts(SCHEMA_X.id, '/edit')],
    ['started over', (one) => one.startOver(SCHEMA_X.id)],
  ];

  it.each(acts.flatMap(([name, act]) => WHEN.map((when) => [name, when, act] as const)))(
    'the contracts are %s, %s of the file: refused, written false, no file next to Y',
    async (name, when, act) => {
      const world = await memoryWorld();
      const previous = await world.get(CONTRACTS_PATH_X);
      const one = await world.open();
      const box = boxOf();
      const fired = during(one, { when, file: CONTRACTS_PATH_X }, () => takeOver(world, box));

      const result = (await act(one)) as { aside: string | null };

      expect(fired()).toBe(true);
      expect(result).toMatchObject({ ok: false, error: { code: 'contracts_path_conflict' } });
      expect(await world.get('project.json')).toBe(box.manifest);
      expect(JSON.parse(await world.get(SCHEMA_X.file)).id).toBe(box.idY);
      expect(await world.has(CONTRACTS_PATH_X)).toBe(false);

      if (name === 'written') {
        expect(result.aside).toBeNull();
      } else {
        expect(await world.inner.readText(result.aside!)).toBe(previous);
      }

      // nothing of the write lies on disk: `isWritten: true` would lock the screen after a reversal
      expect(result).toMatchObject({ isWritten: false });
      await world.healthy();
    },
  );

  it('the file that was written cannot be removed: written true', async () => {
    const world = await memoryWorld();
    const one = await world.open();

    during(one, { when: 'before the write', file: CONTRACTS_PATH_X }, () =>
      takeOver(world, boxOf()),
    );
    one.storage.break('remove', CONTRACTS_PATH_X);
    expect(await one.contracts(SCHEMA_X.id, '/edit')).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten: true,
    });
    expect(await world.has(CONTRACTS_PATH_X)).toBe(true);
  });
});

describe('beyond the ticket: the other writer changes the entry of X itself', () => {
  const MOVED = 'schemas/moved.json';
  const correct = async (world: World): Promise<void> => {
    const hasSheet = await world.has(SCHEMA_X.file);

    if (hasSheet) {
      await world.move(SCHEMA_X.file, MOVED);
    }

    const hasContracts = await world.has(CONTRACTS_PATH_X);

    if (hasContracts) {
      await world.move(CONTRACTS_PATH_X, 'schemas/moved.contracts.json');
    }

    await world.edit((all) =>
      all.map((listedEntry) =>
        listedEntry.id === SCHEMA_X.id ? { ...listedEntry, file: MOVED } : listedEntry,
      ),
    );
  };

  it.each(WHEN)('its path was corrected %s of a save: the edit is in the project', async (when) => {
    const world = await memoryWorld();
    const one = await world.open();
    const fired = during(one, { when, file: SCHEMA_X.file }, () => correct(world));
    const result = await one.save(SCHEMA_X.id, 'edit');

    expect(fired()).toBe(true);
    expect(await world.fileOf(SCHEMA_X.id)).toBe(MOVED);
    ok(result);
    expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
  });

  it.each(WHEN)('its path was corrected %s of a rename: one name in both files', async (when) => {
    const world = await memoryWorld();
    const one = await world.open();

    during(one, { when, file: SCHEMA_X.file }, () => correct(world));
    const result = await one.rename(SCHEMA_X.id, 'New');
    const entry = (await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id)!;

    expect(entry.file).toBe(MOVED);
    ok(result);
    expect([entry.name, JSON.parse(await world.get(MOVED)).name]).toEqual(['New', 'New']);
  });

  it.each(WHEN)(
    'its path was corrected %s of a contracts write: they are read back',
    async (when) => {
      const world = await memoryWorld();
      const one = await world.open();

      during(one, { when, file: CONTRACTS_PATH_X }, () => correct(world));
      ok(await one.contracts(SCHEMA_X.id, '/edit'));
      expect(ok(await (await world.open()).loadContracts(SCHEMA_X.id))).toEqual({
        kind: 'ours',
        doc: contractsOf(SCHEMA_X.id, '/edit'),
      });
    },
  );

  it.each<[string, (world: World) => Promise<void>]>([
    ['gone', (world) => world.remove('project.json')],
    ['not JSON', (world) => world.put('project.json', '{oops')],
  ])('project.json is %s by the second read of a save', async (label, spoil) => {
    const world = await memoryWorld();
    const one = await world.open();

    during(one, { when: 'after the write', file: SCHEMA_X.file }, () => spoil(world));
    const result = await one.save(SCHEMA_X.id, 'edit');

    expect(markOf(JSON.parse(await world.get(SCHEMA_X.file)))).toBe('edit');

    if (label === 'gone') {
      expect(result.ok).toBe(true);
      expect(await world.places()).toEqual([
        [SCHEMA_X.id, SCHEMA_X.file],
        [SCHEMA_Z.id, SCHEMA_Z.file],
      ]);
    } else {
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable', reason: 'corrupt', isSchemaWritten: true },
      });
      expect(await world.get('project.json')).toBe('{oops');
    }
  });

  it.each(['gone', 'not JSON'])(
    'project.json is %s by the second read of a save under a free name',
    async (label) => {
      const world = await memoryWorld();
      const one = await world.open();
      const box = boxOf();

      await takeOver(world, box);
      const files = await world.snap();

      during(one, { when: 'after the write', file: TWO }, () =>
        label === 'gone' ? world.remove('project.json') : world.put('project.json', '{oops'),
      );
      const result = await one.save(SCHEMA_X.id, 'edit');

      expect(result.ok).toBe(label === 'gone');
      expect(markOf(JSON.parse(await world.get(TWO)))).toBe('edit');
      expect(without(await world.snap(), TWO, 'project.json')).toEqual(
        without(files, 'project.json'),
      );

      if (label === 'gone') {
        await world.healthy();
      }
    },
  );
});

it('control: OF_Y and A name the files the scripts watch', () => {
  expect(OF_Y).toEqual([SCHEMA_X.file, CONTRACTS_PATH_X]);
  expect(SCHEMA_A.file).not.toBe(SCHEMA_X.file);
});
