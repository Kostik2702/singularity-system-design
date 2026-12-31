// @vitest-environment node
// How often the disk is asked after a refused and undone edit: the clock is moved by hand, the folder is real.
import { afterEach, beforeEach, expect, describe, it, vi } from 'vitest';
import {
  CONTRACTS_PATH_X,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  SAVED,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  editPart,
  enterRoom,
  lay,
  question,
  refusedWith,
  toldBy,
  undo,
  writesIn,
} from './support';
import type { EditedPart, Room } from './support';

const MINUTE_MS = 60_000;
const realTimeout = globalThis.setTimeout;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(async () => {
  vi.useRealTimers();
  await cleanUp();
});

/** The disk is not on the clock: it is given real time until it has said nothing for a while. */
async function letDiskAnswer(room: Room): Promise<void> {
  for (let quiet = 0, last = -1; quiet < 5; quiet += 1) {
    if (room.calls.log.length !== last) {
      last = room.calls.log.length;
      quiet = 0;
    }

    await new Promise((resolve) => realTimeout(resolve, 4));
  }
}

async function pass(room: Room, ms: number): Promise<void> {
  for (let gone = 0; gone < ms; gone += 1000) {
    vi.advanceTimersByTime(1000);
    await letDiskAnswer(room);
  }
}

/** A refused cycle looks at the file in the place of the sheet once and calls nothing after it. */
function cyclesIn(room: Room): number {
  return room.calls.log.filter((call) => call === `readBytes ${SHEET}`).length;
}

const FILES: Record<EditedPart, Record<string, string>> = {
  sheet: { [SHEET]: OTHER_SHEET },
  contracts: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS },
};

async function refuseThenUndo(
  part: EditedPart,
  { autosave }: { autosave: boolean },
): Promise<Room> {
  const room = await enterRoom({ autosave });

  await lay(room, FILES[part]);
  editPart(room, part);

  if (autosave) {
    await pass(room, 2000);
  } else {
    void room.open().persistence.save();
    await letDiskAnswer(room);
  }

  expect(room.status()).toBe('error');
  room.calls.log = [];
  undo(room);

  return room;
}

describe('a minute after "Undo" with nothing pressed', () => {
  it.each([
    ['sheet', { autosave: true, cycles: 1 }],
    ['sheet', { autosave: false, cycles: 0 }],
    ['contracts', { autosave: true, cycles: 1 }],
    ['contracts', { autosave: false, cycles: 0 }],
  ] as const)('the %s: %o', async (part, { autosave, cycles }) => {
    const room = await refuseThenUndo(part, { autosave });

    await pass(room, MINUTE_MS);

    expect({ cycles: cyclesIn(room), writes: writesIn(room) }).toEqual({ cycles, writes: [] });
    expect(room.status()).toBe('error');
  });
});

describe('what a person does then', () => {
  it.each(['sheet', 'contracts'] as const)('the %s: one "Save" is one cycle', async (part) => {
    const room = await refuseThenUndo(part, { autosave: false });

    void room.open().persistence.save();
    await pass(room, 3000);

    expect({ cycles: cyclesIn(room), writes: writesIn(room) }).toEqual({ cycles: 1, writes: [] });
  });

  it('the way to another diagram under autosave is two cycles, then the question', async () => {
    const room = await refuseThenUndo('sheet', { autosave: true });

    await pass(room, 3000);
    expect(cyclesIn(room)).toBe(1);
    room.calls.log = [];
    room.session.select(SCHEMA_Z.id);
    await pass(room, 3000);

    expect({ cycles: cyclesIn(room), writes: writesIn(room) }).toEqual({ cycles: 2, writes: [] });
    expect(question(room)).not.toBeNull();
    expect(room.open().schemaId).toBe(SCHEMA_X.id);
  });

  it('the timer that fires under the question changes neither the question nor the error', async () => {
    const room = await refuseThenUndo('sheet', { autosave: true });

    room.session.select(SCHEMA_Z.id);
    await letDiskAnswer(room);
    const asked = question(room);

    expect(asked).not.toBeNull();
    await pass(room, 5000);

    expect(question(room)).toBe(asked);
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    expect(writesIn(room)).toEqual([]);
    room.session.answerLeave('discard');
    await pass(room, 1000);
    expect(room.open().schemaId).toBe(SCHEMA_Z.id);
    expect(toldBy(room)).toEqual(SAVED);
  });

  it('"Don\'t save" while the try of the timer waits for the disk lets go, and writes nothing', async () => {
    const room = await refuseThenUndo('sheet', { autosave: false });
    let answer = () => {};

    room.session.select(SCHEMA_Z.id);
    await letDiskAnswer(room);
    expect(question(room)).not.toBeNull();

    room.calls.before(
      'readBytes',
      SHEET,
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );

    void room.open().persistence.save();
    await letDiskAnswer(room);
    expect(room.status()).toBe('saving');
    room.session.answerLeave('discard');
    await letDiskAnswer(room);
    answer();
    await pass(room, 3000);

    expect(room.open().schemaId).toBe(SCHEMA_Z.id);
    expect(toldBy(room)).toEqual(SAVED);
    expect(writesIn(room)).toEqual([]);
    expect(await room.world.get(SHEET)).toBe(OTHER_SHEET);
  });
});
