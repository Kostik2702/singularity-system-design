// «Save schema» or Ctrl+S when X, or half of it, is on the disk again, and the window about X while Y is open.
// Every mixture of what may lie there is in table.test.ts; here is what the person sees.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Tap } from '@tests/storage/stale-project/support';
import { saveStatusState } from '@/features/app-context/test-support';
import { xOfFirstNode } from '@tests/editor/stale-project/observe';
import {
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  active,
  alerts,
  barButton,
  barComes,
  barGoes,
  bars,
  comes,
  ctrlS,
  down,
  enter,
  hold,
  is,
  keep,
  learn,
  listed,
  move,
  opener,
  putBack,
  ready,
  recorded,
  retitle,
  select,
  settle,
  shut,
  store,
  takeOut,
  titleOf,
  toContracts,
  toSheet,
  up,
} from './room';
import type { Room, Taken } from './room';

afterEach(shut);

const DAMAGED = '<<<<<<< HEAD\n{"id": "sch_x"\n=======\n';

function toDiskContent(content: string) {
  return content.replaceAll('Billing', 'С диска').replaceAll('/of/', '/disk/');
}

/** A circle of two writes in memory never lets a timer run, so it is broken from inside. */
function limit(tap: Tap) {
  const { log } = tap;
  const from = log.length;
  const push = log.push.bind(log);

  log.push = (...calls) => {
    if (log.length - from > 400) {
      throw new Error('the calls do not end');
    }

    return push(...calls);
  };
}

/** X is open and gone, nothing of it is edited, the bar stands. The contracts stay loaded after an edit undone. */
async function stand(isLoaded: boolean): Promise<Room & { taken: Taken }> {
  const room = await enter({ autosave: false });

  if (isLoaded) {
    await toContracts();
    await ready();
    retitle('отменено');
    await toSheet(room.user);
  }

  const taken = await takeOut(room.world, SCHEMA_X);

  await learn(room.user);
  await barComes();

  if (isLoaded) {
    await room.user.click(screen.getByTestId('btn-undo'));
    await is('saved');
  }

  expect(store().contracts.kind === 'ready').toBe(isLoaded);
  expect(bars()).toHaveLength(1);
  limit(room.tap);

  return { ...room, taken };
}

async function press({ user }: Room, how: string) {
  return how === 'Ctrl+S' ? ctrlS(user) : user.click(barButton());
}

/** The save is over, and it was the only one; the project opened again has X in its list. */
async function over({ world, tap, seen }: Room, file = SCHEMA_X.file) {
  await barGoes();
  await is('saved');
  await settle();
  const { length } = tap.log;

  await settle();
  expect(tap.log).toHaveLength(length);
  expect(saveStatusState()).toBe('saved');
  expect(seen).toMatchObject({ windows: [], bar: '+-' });
  await recorded(world, file);
  expect(listed().filter((name) => name === SCHEMA_X.name)).toHaveLength(1);
}

async function again({ world }: Room) {
  shut();
  const { user } = await enter({ world });

  expect(listed()).toContain(SCHEMA_X.name);
  expect(bars()).toEqual([]);

  if (active() !== SCHEMA_X.name) {
    await select(user, SCHEMA_X.name);
  }

  expect(alerts()).toEqual([]);
}

const WAYS = ['the button', 'Ctrl+S'];

describe('S-38: X came back: what lies there stays to the byte', () => {
  it.each([true, false].flatMap((isLoaded) => WAYS.map((how) => ({ isLoaded, how }))))(
    'project.json was refused, then all of X came back, other; contracts loaded: $isLoaded; $how',
    async ({ isLoaded, how }) => {
      const room = await stand(isLoaded);
      const { world, tap, taken } = room;

      tap.break('writeText', 'project.json');
      await press(room, how);
      await is('error');
      expect(await world.has(SCHEMA_X.file)).toBe(true);
      expect(bars()).toHaveLength(1);
      tap.mend();
      await putBack(world, taken, toDiskContent);
      const before = await world.snap();

      await press(room, how);
      await over(room);
      expect(await world.snap()).toEqual(before);
      expect(before[SCHEMA_X.file]).not.toBe(taken.files[SCHEMA_X.file]);
      await again(room);
    },
  );

  it.each([true, false].flatMap((isLoaded) => WAYS.map((how) => ({ isLoaded, how }))))(
    'only the files came back, without the entry; contracts loaded: $isLoaded; $how',
    async ({ isLoaded, how }) => {
      const room = await stand(isLoaded);
      const { world, taken } = room;

      for (const [file, content] of Object.entries(taken.files)) {
        await world.put(file, toDiskContent(content));
      }

      await press(room, how);
      await over(room);

      for (const [file, content] of Object.entries(taken.files)) {
        expect(await world.get(file), file).toBe(toDiskContent(content));
      }

      expect(await world.names()).toEqual(['x.contracts.json', 'x.json', 'y.json', 'z.json']);
      await again(room);
    },
  );
});

describe('S-41: at the place of X lies not all of X', () => {
  const copies = async ({ world }: Room) =>
    (await world.names()).filter((name) => name.endsWith('.bak.json'));
  /** The sheet and the contracts at this place are those of the window, and X opens with them. */
  const ours = async (room: Room & { taken: Taken }, file = SCHEMA_X.file) => {
    const { world, taken } = room;
    const beside = file.replace('.json', '.contracts.json');

    expect(JSON.parse(await world.get(file))).toEqual(JSON.parse(taken.files[SCHEMA_X.file]!));
    expect(JSON.parse(await world.get(beside))).toEqual(JSON.parse(taken.files[CONTRACTS_PATH_X]!));
    const { nodes } = store().schema;

    await again(room);
    expect(store().schema.nodes).toEqual(nodes);
  };

  it('other contracts alone: they go into a copy that is told, the next edit loses nothing', async () => {
    const room = await stand(true);
    const { world, user, taken } = room;
    const theirs = toDiskContent(taken.files[CONTRACTS_PATH_X]!);

    expect(theirs).not.toBe(taken.files[CONTRACTS_PATH_X]);
    await world.put(CONTRACTS_PATH_X, theirs);
    await user.click(barButton());
    await over(room);
    const [copy, ...more] = await copies(room);

    expect(more).toEqual([]);
    expect(await world.get(`schemas/${copy}`)).toBe(theirs);
    expect(document.body.textContent).toContain(copy);
    // The next edit of the contracts
    await toContracts();
    await ready();
    retitle('дальше');
    await ctrlS(user);
    await waitFor(async () => expect(await titleOf(world)).toBe('дальше'));
    await is('saved');
    expect(await copies(room)).toEqual([copy]);
    expect(await world.get(`schemas/${copy}`)).toBe(theirs);
  });

  it('contracts alone, equal to those of the window: they are not written, no copy', async () => {
    const room = await stand(true);
    const { world, tap, user, taken } = room;
    // The same value, other bytes: a file written anew would show
    const theirs = JSON.stringify(JSON.parse(taken.files[CONTRACTS_PATH_X]!));

    expect(theirs).not.toBe(taken.files[CONTRACTS_PATH_X]);
    await world.put(CONTRACTS_PATH_X, theirs);
    tap.log = [];
    await user.click(barButton());
    await over(room);
    expect(await world.get(CONTRACTS_PATH_X)).toBe(theirs);
    expect(
      tap.log.filter((call) => call.op.startsWith('write') && call.path.endsWith(CONTRACTS_PATH_X)),
    ).toEqual([]);
    expect(await copies(room)).toEqual([]);
    await ours(room);
  });

  it.each(WAYS)('the entry and the contracts, x.json with merge marks: %s', async (how) => {
    const room = await stand(true);
    const { world, taken } = room;

    await putBack(world, taken);
    await world.put(SCHEMA_X.file, DAMAGED);
    await press(room, how);
    await over(room);
    await ours(room);
  });

  it.each(WAYS)('no entry, x.json with merge marks and the contracts: %s', async (how) => {
    const room = await stand(true);
    const { world, taken } = room;
    const theirs = toDiskContent(taken.files[CONTRACTS_PATH_X]!);

    await world.put(SCHEMA_X.file, DAMAGED);
    await world.put(CONTRACTS_PATH_X, theirs);
    await press(room, how);
    await over(room, 'schemas/x-2.json');
    expect(await world.get(SCHEMA_X.file)).toBe(DAMAGED);
    expect(await world.get(CONTRACTS_PATH_X)).toBe(theirs);
    expect(await copies(room)).toEqual([]);
    await ours(room, 'schemas/x-2.json');
  });

  it.each(WAYS)('no project.json, x.json with merge marks and the contracts: %s', async (how) => {
    const room = await stand(true);
    const { world, taken } = room;

    await world.put(SCHEMA_X.file, DAMAGED);
    await world.put(CONTRACTS_PATH_X, taken.files[CONTRACTS_PATH_X]!);
    await world.remove('project.json');
    await press(room, how);
    await over(room);
    expect((await world.entries()).map((entry) => entry.name).sort()).toEqual([
      'Заказы',
      'Оплата',
      'Склады',
    ]);
    await ours(room);
  });
});

describe('FR-20: whose sheet lies there is asked of this very save and of the refused one (SSD-930)', () => {
  const copies = async ({ world }: Room) =>
    (await world.names()).filter((name) => name.endsWith('.bak.json'));

  /** Before the second reading of project.json the entry gets another file, before the third it is gone. */
  const moveEntryUnderTheSave = ({ world, tap }: Room) => {
    const done: string[] = [];

    tap.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      expect(await world.has(SCHEMA_X.file)).toBe(true);
      await world.edit((all) =>
        all.map((entry) =>
          entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/x2.json' } : entry,
        ),
      );
      done.push('another file');
    });

    tap.before({ op: 'readText', ends: 'project.json', nth: 3 }, async () => {
      await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
      done.push('no entry');
    });

    return done;
  };

  const expectFilesAsTaken = async ({ world, taken }: Room & { taken: Taken }) => {
    for (const file of [SCHEMA_X.file, CONTRACTS_PATH_X]) {
      expect(JSON.parse(await world.get(file))).toEqual(JSON.parse(taken.files[file]!));
    }
  };

  it('the save wrote the sheet, its repeat found it: other contracts beside it go into a copy', async () => {
    const room = await stand(true);
    const { world, user, taken } = room;
    const theirs = toDiskContent(taken.files[CONTRACTS_PATH_X]!);

    expect(theirs).not.toBe(taken.files[CONTRACTS_PATH_X]);
    // The entry is back without the sheet, beside it lie other contracts
    await world.edit((all) => [...taken.entries, ...all]);
    await world.put(CONTRACTS_PATH_X, theirs);
    const done = moveEntryUnderTheSave(room);

    await user.click(barButton());
    await over(room);
    expect(done).toEqual(['another file', 'no entry']);
    await expectFilesAsTaken(room);
    const [copy, ...more] = await copies(room);

    expect(more).toEqual([]);
    expect(await world.get(`schemas/${copy}`)).toBe(theirs);
    expect(document.body.textContent).toContain(copy);
    // The next edit of the contracts
    await toContracts();
    await ready();
    retitle('дальше');
    await ctrlS(user);
    await waitFor(async () => expect(await titleOf(world)).toBe('дальше'));
    await is('saved');
    expect(await copies(room)).toEqual([copy]);
    expect(await world.get(`schemas/${copy}`)).toBe(theirs);
  });

  it('the refused record remembers that the sheet lay there: the repeat leaves both files', async () => {
    const room = await stand(true);
    const { world, tap, user, taken } = room;

    // The first press wrote the sheet itself: what it says of the file must not outlive the second one
    tap.break('writeText', 'project.json');
    await user.click(barButton());
    await is('error');
    expect(JSON.parse(await world.get(SCHEMA_X.file))).toEqual(
      JSON.parse(taken.files[SCHEMA_X.file]!),
    );
    expect(await world.has(CONTRACTS_PATH_X)).toBe(false);
    // Another program lays another sheet and other contracts there, without an entry
    const theirs = Object.entries(taken.files).map(
      ([file, content]) => [file, toDiskContent(content)] as const,
    );

    for (const [file, content] of theirs) {
      await world.put(file, content);
    }

    const lie = async (when: string) => {
      for (const [file, content] of theirs) {
        expect(await world.get(file), `${file} ${when}`).toBe(content);
      }

      expect(await copies(room), when).toEqual([]);
    };

    tap.log = [];
    await user.click(barButton());
    await waitFor(() =>
      expect(
        tap.log.some((call) => call.op === 'writeText' && call.path.endsWith('project.json')),
      ).toBe(true),
    );
    await is('error');
    await settle();
    await lie('after the refusal');
    expect((await world.entries()).some((entry) => entry.id === SCHEMA_X.id)).toBe(false);
    expect(bars()).toHaveLength(1);
    tap.mend();
    await user.click(barButton());
    await over(room);
    await lie('after the repeat');
    await again(room);
  });
});

describe('G-54: only a save of X itself keeps its window away', () => {
  /** X came back with an edit while a mouse button was down, and then `next` is on the sheet, edited. */
  const waiting = async (next: 'X' | 'Y') => {
    const room = await enter({ autosave: false });
    const { world, user, seen } = room;

    await takeOut(world, SCHEMA_X);
    const x = move();

    down();
    await ctrlS(user);
    await is('saved');
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);

    if (next === 'Y') {
      // The keyboard's way: the button of the mouse stays down
      fireEvent.click(opener(SCHEMA_Y.name));
      await waitFor(() => expect(active()).toBe(SCHEMA_Y.name));
    }

    move();
    await settle();
    expect(seen.windows).toEqual([]);

    return room;
  };

  it('the save of the open Y was refused: the window comes', async () => {
    const { tap, user, seen } = await waiting('Y');

    tap.break('writeText', SCHEMA_Y.file);
    await ctrlS(user);
    await is('error');
    up();
    await comes();
    expect(saveStatusState()).toBe('error');
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });

  it('the save of the open Y goes on: the window comes, at the latest when that write is over', async () => {
    const { world, tap, user, seen } = await waiting('Y');
    const gate = hold(tap, 'writeText', SCHEMA_Y.file);

    await ctrlS(user);
    await waitFor(() => expect(gate.reached()).toBe(true));
    up();
    await settle();
    await gate.release();
    await comes();
    await is('saved');
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
    await recorded(world);
  });

  it('the next save of X itself was refused: the window waits for a save that passes', async () => {
    const { tap, user, seen } = await waiting('X');

    tap.break('writeText', SCHEMA_X.file);
    await ctrlS(user);
    await is('error');
    up();
    await settle();
    expect(seen.windows).toEqual([]);
    tap.mend();
    await ctrlS(user);
    await comes();
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });
});
