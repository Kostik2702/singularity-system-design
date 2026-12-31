// @vitest-environment node
// The contracts of an edge that the sheet lacks (`e2`) are never written over without a copy, whatever call of the disk
// fails, whatever comes back and whatever the edge is called.
import { afterEach, describe, expect, it } from 'vitest';
import {
  BACKUP,
  BOTH,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Z,
  createCall,
  fileOf,
  expectKeptOnce,
  latin,
  createRoom,
  sweepRooms,
  waitUntil,
} from './room';
import type { Room } from './room';

afterEach(sweepRooms);
const OLD = latin(fileOf(BOTH));
const ONE = { e1: [createCall('c1')] };

describe('every call of the disk fails in turn, then another one at the repeat', () => {
  const edit = async (room: Room) => {
    await room.enter();
    room.title('mine');
  };

  const turn = async (room: Room) => {
    await room
      .open()
      .contracts.withContracts(() => room.dispatch({ type: 'reverseEdge', id: 'e1' }));
  };

  it.each([
    ['an edit', { act: edit, titles: { e1: ['mine'] }, least: 8 }],
    ['a reversal', { act: turn, titles: { e1: ['c1'] }, least: 12 }],
  ] as const)(
    '%s',
    async (_what, { act, titles, least }) => {
      /** Two saves with a failure at call `first` and `second` of each (0: none), and a save on a sound disk. */
      const run = async (first: number, second: number) => {
        const room = await createRoom();

        await act(room);
        const reached: number[] = [];
        let isUnread = false;

        for (const failAt of [first, second]) {
          const from = room.calls.log.length;

          room.calls.fails = (entry, at) => {
            isUnread ||= at - from === failAt && entry === `readBytes ${BACKUP}`;

            return at - from === failAt;
          };

          await room.save();
          reached.push(room.calls.log.length - from);
          const label = `${first}, ${second}: ${room.calls.log.slice(from).join(' | ')}`;

          expect(await room.lost(), label).toEqual([]);
          // The bar is there when the contracts are, and not before
          const hasLanded = !(await room.disk())!.includes('"c2"');

          expect(room.bars().length, label).toBe(hasLanded ? 1 : 0);
        }

        room.calls.fails = null;
        await room.save();
        expect(room.status()).toBe('saved');

        if (isUnread) {
          // The copy made before could not be looked at: another one is made, nothing is lost
          expect(await room.copies()).toEqual([OLD, OLD]);
          expect(room.bars()).toHaveLength(1);
          expect(await room.titles()).toEqual(titles);
        } else {
          await expectKeptOnce(room, { was: OLD, titles });
        }

        return reached;
      };

      const [calls] = await run(0, 0);

      expect(calls).toBeGreaterThanOrEqual(least);

      for (let first = 1; first <= calls!; first += 1) {
        const [, next] = await run(first, 0);

        for (let second = 1; second <= next!; second += 1) {
          await run(first, second);
        }
      }
    },
    120_000,
  );
});

describe('"Start over" in a session that saw the lying edge', () => {
  it('the copy with e2 is put back afterwards: the next write copies it again', async () => {
    const room = await createRoom();

    await room.enter();
    room.leave();
    await room.world.put(CONTRACTS_PATH_X, '{"broken');
    await room.enter();
    expect(room.phase()).toBe('blocked');
    await room.open().contracts.startOver();
    expect(room.shown).toMatchObject([{ kind: 'contractsStartedOver' }]);
    expect(await room.copies()).toEqual(['{"broken']);
    await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
    room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('new') });
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.lost()).toEqual([]);
    expect((await room.copies()).toSorted()).toEqual([OLD, '{"broken'].toSorted());
    expect(await room.titles()).toEqual({ e1: ['new'] });
    expect(room.bars()).toMatchObject([{ hasDropped: true }]);
  });

  it('the file is sound and has e2 by the moment of "Start over": it is copied, and once more when put back', async () => {
    const room = await createRoom({ file: '{"broken' });

    await room.enter();
    await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
    await room.open().contracts.startOver();
    expect(await room.copies()).toEqual([OLD]);
    await room.world.move((await room.copyNames())[0]!, CONTRACTS_PATH_X);
    room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('new') });
    await room.save();
    expect(await room.copies()).toEqual([OLD]);
    expect(await room.titles()).toEqual({ e1: ['new'] });
  });
});

type Part = 'entry' | 'sheet' | 'contracts';

interface Taken {
  sheet: string;
  entries: Awaited<ReturnType<Room['world']['entries']>>;
}

async function takeAway(room: Room, gone: readonly Part[]) {
  if (gone.includes('entry')) {
    await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  }

  if (gone.includes('sheet')) {
    await room.world.remove(SCHEMA_X.file);
  }

  if (gone.includes('contracts')) {
    await room.world.remove(CONTRACTS_PATH_X);
  }
}

async function bringBack(room: Room, gone: readonly Part[], { sheet, entries }: Taken) {
  if (gone.includes('sheet')) {
    await room.world.put(SCHEMA_X.file, sheet);
  }

  if (gone.includes('contracts')) {
    await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
  }

  if (gone.includes('entry')) {
    await room.world.edit(() => entries);
  }
}

async function saveAndRepeat(room: Room) {
  await room.save();

  if (room.status() === 'error') {
    await room.save();
  }
}

describe('the schema is gone and comes back, the contracts with e2', () => {
  const PARTS = ['entry', 'sheet', 'contracts'] as const;
  const some = [1, 2, 3, 4, 5, 6, 7].map((bits) => PARTS.filter((_, i) => bits & (1 << i)));
  const cases = some.flatMap((gone) =>
    [false, true].flatMap((isEditedBefore) =>
      [false, true].map((isBroughtBack) => ({ gone, isEditedBefore, isBroughtBack })),
    ),
  );

  it.each(cases)(
    'gone: $gone, edited before: $isEditedBefore, brought back: $isBroughtBack',
    async ({ gone, isEditedBefore, isBroughtBack }) => {
      const room = await createRoom();

      await room.enter();

      if (isEditedBefore) {
        room.title('before');
        await room.save();
        await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
      }

      const entries = await room.world.entries();
      const sheet = await room.world.get(SCHEMA_X.file);

      await takeAway(room, gone);
      await room.session.rename(SCHEMA_Z.id, 'Z two');

      if (isBroughtBack) {
        await bringBack(room, gone, { sheet, entries });
      }

      await room.save();
      expect(await room.lost()).toEqual([]);
      room.title('mine');
      await saveAndRepeat(room);

      expect(room.status()).toBe('saved');
      expect(await room.lost()).toEqual([]);
      expect(await room.titles()).toEqual({ e1: ['mine'] });
      // `e2` is in one copy for every time it lay on the disk when the window wrote
      const hasCopy = isBroughtBack || !gone.includes('contracts');

      expect(await room.copies()).toEqual(
        Array(Number(isEditedBefore) + Number(hasCopy)).fill(OLD),
      );
      expect(room.bars()).toHaveLength(Number(isEditedBefore) + Number(hasCopy));
      expect(room.bars().every((bar) => bar.hasDropped)).toBe(true);
    },
  );
});

it('autosave: an edit while the first write is under way is written too, the copy is one', async () => {
  const room = await createRoom({ autosave: true });

  await room.enter();
  room.calls.before('writeText', CONTRACTS_PATH_X, () => room.title('second'));
  room.title('first');
  await waitUntil(async () => expect(await room.titles()).toEqual({ e1: ['second'] }));
  await waitUntil(() => expect(room.status()).toBe('saved'));
  await expectKeptOnce(room, { was: OLD, titles: { e1: ['second'] } });
});

it('the window closes right after the edit, autosave is on: the copy is there', async () => {
  const room = await createRoom({ autosave: true });

  await room.enter();
  room.title('mine');
  room.session.dispose();
  await waitUntil(async () => expect(await room.titles()).toEqual({ e1: ['mine'] }));
  expect(await room.copies()).toEqual([OLD]);
});

describe('an edge of this session beside the lying one', () => {
  const LAY = { ...BOTH, e3: [createCall('c3')] };
  const WAS = latin(fileOf(LAY));

  it.each([
    ['nothing fails', false],
    ['the write with the edge deleted fails and is repeated', true],
  ])(
    'deleted, written, brought back by "Undo": its contracts are whole; %s',
    async (_what, isBroken) => {
      const room = await createRoom({ sheet: ['e1', 'e3'], file: LAY });

      await room.enter();
      room.remove('e3');
      room.title('mine');

      if (isBroken) {
        room.calls.failNext('writeText', CONTRACTS_PATH_X);
      }

      await room.save();
      expect(room.status()).toBe(isBroken ? 'error' : 'saved');

      if (isBroken) {
        await room.save();
      }

      // The contracts of an edge deleted in this session stay in the file until the next one
      await expectKeptOnce(room, { was: WAS, titles: { e1: ['mine'], e3: ['c3'] } });
      room.editor().undo();
      room.editor().undo();
      expect(room.editor().schema.edges.map((edge) => edge.id)).toEqual(['e1', 'e3']);

      if (isBroken) {
        room.calls.failNext('writeText', CONTRACTS_PATH_X);
      }

      await room.save();

      if (isBroken) {
        await room.save();
      }

      expect(room.status()).toBe('saved');
      await expectKeptOnce(room, { was: WAS, titles: { e1: ['c1'], e3: ['c3'] } });
      // Deleted once more, the same file put anew and not read, the repeat: e3 is of this session, no copy is made
      room.remove('e3');
      room.title('late');
      await room.world.put(CONTRACTS_PATH_X, await room.world.get(CONTRACTS_PATH_X));
      room.calls.failNext('readBytes', CONTRACTS_PATH_X);
      await room.save();
      expect(room.status()).toBe('error');
      await room.save();
      expect(room.status()).toBe('saved');
      await expectKeptOnce(room, { was: WAS, titles: { e1: ['late'], e3: ['c3'] } });
    },
  );
});

describe('the file is replaced by one that says the same in other bytes', () => {
  const tight = (edges: object) =>
    JSON.stringify({ formatVersion: 1, schemaId: SCHEMA_X.id, edges });

  it('before the first write: the copy is the bytes that lie there', async () => {
    const room = await createRoom();

    await room.enter();
    await room.world.put(CONTRACTS_PATH_X, tight(BOTH));
    room.title('mine');
    await room.save();
    await expectKeptOnce(room, { was: latin(tight(BOTH)), titles: { e1: ['mine'] } });
  });

  it('after it, what the window wrote in other spaces: nothing to copy', async () => {
    const room = await createRoom();

    await room.enter();
    room.title('mine');
    await room.save();
    await room.world.put(CONTRACTS_PATH_X, tight({ e1: [createCall('c1', 'mine')] }));
    room.title('again');
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['again'] } });
  });
});

describe('names of the prototype', () => {
  it.each(['constructor', 'hasOwnProperty', 'toString'])('the lying edge is "%s"', async (id) => {
    const lay = fileOf({ e1: [createCall('c1')], [id]: [createCall('c2')] });
    const room = await createRoom({ file: lay });

    await room.enter();
    room.title('mine');
    await room.save();
    await expectKeptOnce(room, { was: latin(lay), titles: { e1: ['mine'] } });
    room.title('again');
    await room.save();
    await expectKeptOnce(room, { was: latin(lay), titles: { e1: ['again'] } });
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });

  it('"__proto__" is a damaged file: at the entry it is not read, before a write it is copied', async () => {
    const lay = fileOf(BOTH).replace('"e2"', '"__proto__"');
    const at = await createRoom({ file: lay });

    await at.enter();
    expect(at.phase()).toBe('blocked');
    const room = await createRoom();

    await room.enter();
    await room.world.put(CONTRACTS_PATH_X, lay);
    room.title('mine');
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.copies()).toEqual([latin(lay)]);
    expect(await room.titles()).toEqual({ e1: ['mine'] });
    expect(room.bars()).toHaveLength(1);
  });
});

describe('the reason goes with the copy that is named', () => {
  const add = (room: Room) =>
    room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('new') });
  const hasDroppedOfBar = async (room: Room, was: string) => {
    const snap = await room.world.snap();
    const [last] = room.bars();

    expect(room.bars()).toHaveLength(1);
    expect(snap[last!.path!.slice(room.dir.length + 1)]).toBe(latin(was));

    return last!.hasDropped === true;
  };

  const start = async () => {
    const room = await createRoom({ file: null });

    await room.enter();
    add(room);

    return room;
  };

  it.each([
    ['has e2', BOTH, true],
    ['has the edges of the sheet alone', ONE, false],
  ])('no file at the entry, one that %s appeared', async (_what, edges, isDropped) => {
    const room = await start();

    await room.world.put(CONTRACTS_PATH_X, fileOf(edges));
    await room.save();
    expect(await hasDroppedOfBar(room, fileOf(edges))).toBe(isDropped);
  });

  it.each([
    ['without e2, then with it', { one: ONE, two: BOTH, isDropped: true }],
    ['with e2, then without it', { one: BOTH, two: ONE, isDropped: false }],
  ])('two copies, the write failed between them: %s', async (_what, { one, two, isDropped }) => {
    const room = await start();

    await room.world.put(CONTRACTS_PATH_X, fileOf(one));
    room.calls.failNext('writeText', CONTRACTS_PATH_X);
    await room.save();
    expect(room.status()).toBe('error');
    await room.world.put(CONTRACTS_PATH_X, fileOf(two));
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.copies()).toHaveLength(2);
    expect(await hasDroppedOfBar(room, fileOf(two))).toBe(isDropped);
    expect(await room.lost()).toEqual([]);
  });
});

it('the sheet is lost in the middle of the session, its contracts with e2 lie there: written after a copy', async () => {
  const room = await createRoom({ file: ONE });

  await room.enter();
  room.title('one');
  await room.save();
  expect(room.shown).toEqual([]);
  await room.world.remove(SCHEMA_X.file);
  await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
  room.title('mine');
  await room.save();

  if (room.status() === 'error') {
    await room.save();
  }

  expect(room.status()).toBe('saved');
  expect(await room.lost()).toEqual([]);
  await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
  expect(JSON.parse(await room.world.get(SCHEMA_X.file))).toMatchObject({ id: SCHEMA_X.id });
});

it('the copy was made, the write failed, e2 is gone from the file at the repeat: the bar names that copy and its reason', async () => {
  const room = await createRoom();

  await room.enter();
  room.title('mine');
  room.calls.failNext('writeText', CONTRACTS_PATH_X);
  await room.save();
  expect(room.status()).toBe('error');
  expect(room.bars()).toEqual([]);
  await room.world.put(CONTRACTS_PATH_X, fileOf(ONE));
  await room.save();
  expect(room.status()).toBe('saved');
  await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
});

it('e2 is seen first by a write that fails: the next write looks at the file though the schema is back in its place', async () => {
  const room = await createRoom({ file: ONE });

  await room.enter();
  const entries = await room.world.entries();
  const sheet = await room.world.get(SCHEMA_X.file);

  await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  await room.world.remove(SCHEMA_X.file);
  await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
  room.title('mine');
  room.calls.failNext('writeBytes', BACKUP);
  await room.save();
  expect(room.status()).toBe('error');
  expect(await room.copies()).toEqual([]);
  expect(await room.disk()).toBe(OLD);
  await room.world.put(SCHEMA_X.file, sheet);
  await room.world.edit(() => entries);
  await room.save();

  if (room.status() === 'error') {
    await room.save();
  }

  expect(room.status()).toBe('saved');
  expect(await room.lost()).toEqual([]);
  await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
});
