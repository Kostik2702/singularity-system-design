// @vitest-environment node
// Something goes wrong at every call of a save in turn: a refusal, a change of the file, the person who leaves.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { Calls, waitUntil } from '@tests/editor/stale-project/orphan/room';
import { handsOf, openRoom } from '@tests/editor/stale-project/orphan/room/window';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import {
  CONTRACTS_PATH_X,
  OWN,
  SCHEMA_Z,
  WITH_ORPHAN,
  cleanUp,
  createCall,
  enterRoom,
  expectCopies,
  expectQuiet,
  fileOf,
  latin,
  putNow,
  putTheirs,
  reverse,
  saveTitle,
  sourceOfEdge,
  theirs,
} from './support';
import type { Edges, Room } from './support';
import { TWICE } from './repeated/files';

afterEach(cleanUp);

/** What lies there, what is owed a copy, and why. */
const CASES = [
  { what: 'nobody else wrote', file: OWN, comes: null, owed: [], reasons: [] },
  { what: 'another version', file: OWN, comes: theirs(), owed: [theirs()], reasons: ['changed'] },
  {
    what: 'an edge that is not there',
    file: WITH_ORPHAN,
    comes: null,
    owed: [fileOf(WITH_ORPHAN)],
    reasons: ['dropped edges'],
  },
  {
    what: 'an entry written twice before the entry into the view',
    file: TWICE,
    comes: null,
    owed: [TWICE],
    reasons: ['repeated key'],
  },
  {
    what: 'an entry written twice by another program',
    file: OWN,
    comes: TWICE,
    owed: [TWICE],
    reasons: ['repeated key'],
  },
];

interface Prepared {
  file: Edges | string;
  comes: string | null;
}

async function prepare({ file, comes }: Prepared): Promise<Room> {
  const room = await enterRoom({ file });

  if (comes !== null) {
    await putTheirs(room, comes);
  }

  room.calls.log = [];
  room.calls.over = [];

  return room;
}

/** `run` for the first call, the second and so on, until a save makes no more calls. Returns their number. */
async function forEveryCall(run: (call: number) => Promise<boolean>): Promise<number> {
  for (let call = 1; ; call += 1) {
    const isMet = await run(call);

    if (!isMet) {
      return call - 1;
    }

    await cleanUp();
  }
}

for (const { what, owed, reasons, ...prepared } of CASES) {
  describe(what, () => {
    it('an edit, every call refused in turn: one copy at most, the edit is written by the next save', async () => {
      const count = await forEveryCall(async (call) => {
        const room = await prepare(prepared);
        let isMet = false;

        room.calls.fails = (_entry, at) => {
          isMet ||= at === call;

          return at === call;
        };

        await saveTitle(room, 'mine');
        room.calls.fails = null;
        expect(room.editor().contracts).toMatchObject({
          doc: { edges: { e1: [{ title: 'mine' }] } },
        });
        await room.save();
        await expectCopies(room, { files: owed, reasons, title: 'mine' });

        return isMet;
      });

      expect(count).toBeGreaterThanOrEqual(owed.length === 0 ? 5 : 8);
    });

    it('a reversal, every call refused in turn: both halves land with one copy at most', async () => {
      const count = await forEveryCall(async (call) => {
        const room = await prepare(prepared);
        let isMet = false;

        await reverse(room);

        room.calls.fails = (_entry, at) => {
          isMet ||= at === call;

          return at === call;
        };

        await room.save();
        room.calls.fails = null;
        await room.save();
        await expectCopies(room, { files: owed, reasons, title: 'c1' });
        expect(await sourceOfEdge(room)).toBe('n_2');

        return isMet;
      });

      expect(count).toBeGreaterThanOrEqual(owed.length === 0 ? 7 : 10);
    });
  });
}

describe('the person goes away at every call of the save', () => {
  it.each<[string, (room: Room) => unknown, boolean]>([
    ['to another diagram', (room) => room.session.select(SCHEMA_Z.id), true],
    ['to the list of projects', (room) => room.session.leave(), false],
    ['out of the view', (room) => room.leave(), true],
    [
      'out of the view and back',
      (room) => {
        room.leave();
        void room.enter();
      },
      true,
    ],
    ['the window is gone', (room) => room.session.dispose(), false],
  ])('%s', async (_what, go, hasBar) => {
    const count = await forEveryCall(async (call) => {
      const room = await prepare({ file: OWN, comes: theirs() });
      let isMet = false;

      room.calls.fails = (_entry, at) => {
        if (at === call) {
          isMet = true;
          go(room);
        }

        return false;
      };

      const { persistence } = room.open();

      room.title('mine');
      await persistence.save();
      await waitUntil(async () => expect(await room.titles()).toEqual({ e1: ['mine'] }));
      await waitUntil(() => expect(persistence.status).not.toBe('saving'));
      expect(await room.copies()).toEqual([latin(theirs())]);

      if (hasBar) {
        await waitUntil(() => expect(room.bars()).toHaveLength(1));
      }

      return isMet;
    });

    expect(count).toBeGreaterThanOrEqual(8);
  });
});

describe('an autosave or an edit comes at every call of the save', () => {
  it.each<[string, string | null]>([
    ['nobody else wrote', null],
    ['another version lies there', theirs()],
  ])('%s: both edits land, one copy at most', async (_what, comes) => {
    const count = await forEveryCall(async (call) => {
      const room = await prepare({ file: OWN, comes });
      let isMet = false;

      room.calls.fails = (_entry, at) => {
        if (at === call) {
          isMet = true;
          room.title('second');
          void room.open().persistence.save();
        }

        return false;
      };

      await saveTitle(room, 'first');
      await room.save();

      if (isMet) {
        const files = comes === null ? [] : [comes];

        await expectCopies(room, { files, reasons: files.map(() => 'changed'), title: 'second' });
      }

      return isMet;
    });

    expect(count).toBeGreaterThanOrEqual(comes === null ? 5 : 8);
  });

  it('another version comes while the second save waits for the first: copied by the second', async () => {
    const room = await enterRoom();

    room.calls.before('writeText', CONTRACTS_PATH_X, () => {
      room.title('second');
      void room.open().persistence.save();
      // The mark after the write is asked by now
      room.calls.before('writeText', 'project.json', () => putTheirs(room));
    });

    await saveTitle(room, 'first');
    await room.save();

    await expectCopies(room, { files: [theirs()], reasons: ['changed'], title: 'second' });
  });
});

/** Puts `content` before the call number `call`; counts the marks asked from there to the write of the file. */
function meddle(room: Room, call: number, content: string) {
  const seen = { isMet: false, marks: 0 };
  let isWritten = false;

  room.calls.fails = (entry, at) => {
    if (at === call) {
      seen.isMet = true;
      putNow(room, content);
    }

    if (seen.isMet && !isWritten && entry === `fileMark ${CONTRACTS_PATH_X}`) {
      seen.marks += 1;
    }

    isWritten ||= entry === `writeText ${CONTRACTS_PATH_X}`;

    return false;
  };

  return seen;
}

describe('another version comes before every call of the save', () => {
  it.each([
    // Two looks for the place, the mark; then the read, the list, the copy and the second mark
    ['the known file lay there', null, 3],
    ['another version lay there', theirs('first'), 7],
  ])('%s: copied, unless it came after the last mark', async (_what, lay, calls) => {
    let guarded = 0;

    await forEveryCall(async (call) => {
      const room = await prepare({ file: OWN, comes: lay });
      const seen = meddle(room, call, theirs('second'));

      await saveTitle(room, 'mine');
      room.calls.fails = null;
      await saveTitle(room, 'last');

      if (seen.marks > 0) {
        guarded += 1;
        expect(await room.copies(), `before the call ${call}`).toContain(latin(theirs('second')));
      }

      return seen.isMet;
    });

    expect(guarded).toBe(calls);
  });
});

describe('ids that every object has', () => {
  it.each(['constructor', '__proto__', 'hasOwnProperty', 'toString'])(
    'contracts of an edge named %s are in the copy',
    async (id) => {
      const room = await enterRoom();
      const file = fileOf({ ...OWN, e2: [createCall('c2')] }).replace('"e2"', JSON.stringify(id));

      await putTheirs(room, file);
      await saveTitle(room, 'mine');

      expect(await room.copies()).toEqual([latin(file)]);
      expect(room.bars()).toHaveLength(1);
      expect(await room.titles()).toEqual({ e1: ['mine'] });
      await saveTitle(room, 'again');
      expect(await room.copies()).toHaveLength(1);
    },
  );
});

describe('the place of the file', () => {
  it('is a folder: refused, the folder stays, the save passes once it is gone', async () => {
    const room = await enterRoom();
    const place = room.world.path(CONTRACTS_PATH_X);

    await room.world.remove(CONTRACTS_PATH_X);
    await fs.mkdir(place);
    await saveTitle(room, 'mine');
    expect(room.status()).toBe('error');
    expect((await fs.stat(place)).isDirectory()).toBe(true);
    await fs.rmdir(place);
    await room.save();

    await expectQuiet(room, 'mine');
  });

  it('is written in place, the file number stays', async () => {
    const room = await enterRoom();

    await fs.writeFile(room.world.path(CONTRACTS_PATH_X), theirs());
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [theirs()], reasons: ['changed'], title: 'mine' });
  });
});

it('two windows over one folder write in turn: whatever one did not know has a copy', async () => {
  const room = await enterRoom();
  const view = await openRoom({
    world: room.world,
    disk: new NodeFsAdapter(),
    calls: new Calls(),
    shown: [],
    isAutosaveOn: false,
  });
  const other = handsOf(view);

  await other.enter();
  const written: string[] = [];

  for (const [index, hand] of [room, other, room, other].entries()) {
    hand.title(`write ${index}`);
    await hand.save();
    expect(hand.status()).toBe('saved');
    written.push(latin(await room.world.get(CONTRACTS_PATH_X)));
  }

  const copies = await room.copies();

  // The first write went over the file both had read, the last one lies in its place
  expect(copies.sort()).toEqual(written.slice(0, 3).sort());
});
