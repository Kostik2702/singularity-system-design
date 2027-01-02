// @vitest-environment node
// The code of a deletion is a chunk of its own, loaded inside the place the deletion holds in the write queue: while it
// loads the next write waits, and when it does not load nothing on the disk has changed.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { World, Window } from '@tests/storage/stale-project/support';
import { SCHEMA_A, SCHEMA_B, memoryWorld, ok } from '@tests/storage/stale-project/support';
import { nextTask } from '@/storage/testing/tasks';

const chunk = {
  asked: 0,
  load: () => Promise.resolve(),
};

// A factory registered anew is asked anew: in every test the chunk loads as for the first time
beforeEach(() => {
  vi.resetModules();
  chunk.asked = 0;
  chunk.load = () => Promise.resolve();

  vi.doMock('@/storage/projects/contracts/sweep/deletion', async (importOriginal) => {
    chunk.asked += 1;
    await chunk.load();

    return importOriginal<object>();
  });
});

/** Turns of the event loop enough for everything that does not wait for the chunk. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await nextTask();
  }
}

function holdChunk(): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  chunk.load = () => held;

  return release;
}

async function openShop(): Promise<{ world: World; one: Window }> {
  const world = await memoryWorld([SCHEMA_A, SCHEMA_B]);

  return { world, one: await world.open() };
}

function callsOf({ world, one }: { world: World; one: Window }): string[] {
  return one.storage.log.map(({ op, path }) => `${op} ${path.slice(world.dir.length + 1)}`);
}

const DELETION = [
  'readText project.json',
  'writeText project.json',
  'readBytes schemas/a.json',
  'readBytes schemas/a.contracts.json',
  'remove schemas/a.json',
  'remove schemas/a.contracts.json',
];

describe('while the chunk loads', () => {
  it('the save of another schema waits, and the writes keep their order', async () => {
    const shop = await openShop();
    const { world, one } = shop;
    const release = holdChunk();

    const dropping = one.drop(SCHEMA_A.id);
    const saving = one.save(SCHEMA_B.id, 'edit');

    await settle();
    expect({ asked: chunk.asked, calls: callsOf(shop) }).toEqual({ asked: 1, calls: [] });

    release();
    ok(await dropping);
    ok(await saving);

    const calls = callsOf(shop);

    expect(calls.slice(0, DELETION.length)).toEqual(DELETION);
    expect(calls.slice(DELETION.length)).toContain('writeText schemas/b.json');
    expect(await world.places()).toEqual([[SCHEMA_B.id, SCHEMA_B.file]]);
    expect(await world.markIn(SCHEMA_B.id)).toBe('edit');
  });

  it('a save asked for before the deletion ends first, and the chunk is not asked for', async () => {
    const shop = await openShop();
    const release = holdChunk();
    let reach = () => {};
    const parked = new Promise<void>((resolve) => {
      reach = resolve;
    });

    shop.one.storage.before({ op: 'writeText', ends: SCHEMA_A.file, nth: 1 }, () => parked);
    const saving = shop.one.save(SCHEMA_A.id, 'edit');
    const dropping = shop.one.drop(SCHEMA_A.id);

    await settle();
    expect(chunk.asked).toBe(0);

    release();
    reach();
    ok(await saving);
    ok(await dropping);

    expect(callsOf(shop).slice(-DELETION.length)).toEqual(DELETION);
    expect(await shop.world.names()).toEqual(['b.contracts.json', 'b.json']);
  });
});

describe('the chunk does not load', () => {
  function breakChunk(): void {
    chunk.load = () => Promise.reject(new Error('the chunk is not there'));
  }

  it('refused with io, no call to the disk, every file and the list as they were', async () => {
    const shop = await openShop();
    const before = await shop.world.snap();

    breakChunk();
    const answer = await shop.one.drop(SCHEMA_A.id);

    expect(answer).toMatchObject({
      ok: false,
      error: { code: 'io', path: shop.world.path('project.json') },
    });
    expect(callsOf(shop)).toEqual([]);
    expect(await shop.world.snap()).toEqual(before);
    expect(shop.one.fileOf(SCHEMA_A.id)).toBe(SCHEMA_A.file);
  });

  it('the next write of the queue goes through, and so does the second attempt', async () => {
    const shop = await openShop();

    breakChunk();
    const [refused, saved] = await Promise.all([
      shop.one.drop(SCHEMA_A.id),
      shop.one.save(SCHEMA_B.id, 'edit'),
    ]);

    expect(refused.ok).toBe(false);
    ok(saved);
    expect(await shop.world.fileOf(SCHEMA_A.id)).toBe(SCHEMA_A.file);

    chunk.load = () => Promise.resolve();
    ok(await shop.one.drop(SCHEMA_A.id));

    expect(await shop.world.names()).toEqual(['b.contracts.json', 'b.json']);
    expect(await shop.world.markIn(SCHEMA_B.id)).toBe('edit');
  });
});
