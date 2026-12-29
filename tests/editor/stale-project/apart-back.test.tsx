// SSD-835 (tester), S-38, S-41 and G-54: «Сохранить схему» or Ctrl+S when X, or a half of it, is on the disk again,
// also after a refusal of `project.json`; and the window about X while another schema is open. Every mixture of what may
// lie there is in `apart-table.test.ts`; here is what the person sees and what the project opened again shows.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Tap } from '@tests/storage/stale-project/support';
import {
  X,
  XC,
  Y,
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
  placeOf,
  putBack,
  ready,
  recorded,
  retitle,
  select,
  settle,
  shut,
  status,
  store,
  takeOut,
  titleOf,
  toContracts,
  toSheet,
  up,
} from './apart-room';
import type { Room, Taken } from './apart-room';

afterEach(shut);

const DAMAGED = '<<<<<<< HEAD\n{"id": "sch_x"\n=======\n';
const OTHER = (content: string) =>
  content.replaceAll('Billing', 'С диска').replaceAll('/of/', '/disk/');
/** A circle of two writes in memory never lets a timer run, so it is broken from inside. */
const limit = (tap: Tap) => {
  const { log } = tap;
  const from = log.length;
  const push = log.push.bind(log);

  log.push = (...calls) => {
    if (log.length - from > 400) {
      throw new Error('the calls do not end');
    }

    return push(...calls);
  };
};

/** X is open and gone, nothing of it is edited, the bar stands. The contracts stay loaded after an edit undone. */
const stand = async (loaded: boolean): Promise<Room & { taken: Taken }> => {
  const room = await enter({ autosave: false });

  if (loaded) {
    await toContracts();
    await ready();
    retitle('отменено');
    await toSheet(room.user);
  }

  const taken = await takeOut(room.w, X);

  await learn(room.user);
  await barComes();

  if (loaded) {
    await room.user.click(screen.getByTestId('btn-undo'));
    await is('saved');
  }

  expect(store().contracts.kind === 'ready').toBe(loaded);
  expect(bars()).toHaveLength(1);
  limit(room.tap);

  return { ...room, taken };
};

const press = async ({ user }: Room, how: string) =>
  how === 'Ctrl+S' ? ctrlS(user) : user.click(barButton());
/** The save is over, and it was the only one; the project opened again has X in its list. */
const over = async ({ w, tap, seen }: Room, file = X.file) => {
  await barGoes();
  await is('saved');
  await settle();
  const { length } = tap.log;

  await settle();
  expect(tap.log).toHaveLength(length);
  expect(status()).toBe('saved');
  expect(seen).toMatchObject({ windows: [], bar: '+-' });
  await recorded(w, file);
  expect(listed().filter((name) => name === X.name)).toHaveLength(1);
};

const again = async ({ w }: Room) => {
  shut();
  const { user } = await enter({ world: w });

  expect(listed()).toContain(X.name);
  expect(bars()).toEqual([]);

  if (active() !== X.name) {
    await select(user, X.name);
  }

  expect(alerts()).toEqual([]);
};

const WAYS = ['the button', 'Ctrl+S'];

describe('S-38: X came back: what lies there stays to the byte', () => {
  it.each([true, false].flatMap((loaded) => WAYS.map((how) => ({ loaded, how }))))(
    'project.json was refused, then all of X came back, other; contracts loaded: $loaded; $how',
    async ({ loaded, how }) => {
      const room = await stand(loaded);
      const { w, tap, taken } = room;

      tap.break('writeText', 'project.json');
      await press(room, how);
      await is('error');
      expect(await w.has(X.file)).toBe(true);
      expect(bars()).toHaveLength(1);
      tap.mend();
      await putBack(w, taken, OTHER);
      const before = await w.snap();

      await press(room, how);
      await over(room);
      expect(await w.snap()).toEqual(before);
      expect(before[X.file]).not.toBe(taken.files[X.file]);
      await again(room);
    },
  );

  it.each([true, false].flatMap((loaded) => WAYS.map((how) => ({ loaded, how }))))(
    'only the files came back, without the entry; contracts loaded: $loaded; $how',
    async ({ loaded, how }) => {
      const room = await stand(loaded);
      const { w, taken } = room;

      for (const [file, content] of Object.entries(taken.files)) {
        await w.put(file, OTHER(content));
      }

      await press(room, how);
      await over(room);

      for (const [file, content] of Object.entries(taken.files)) {
        expect(await w.get(file), file).toBe(OTHER(content));
      }

      expect(await w.names()).toEqual(['x.contracts.json', 'x.json', 'y.json', 'z.json']);
      await again(room);
    },
  );
});

describe('S-41: at the place of X lies not all of X', () => {
  const copies = async ({ w }: Room) => (await w.names()).filter((n) => n.endsWith('.bak.json'));
  /** The sheet and the contracts at this place are those of the window, and X opens with them. */
  const ours = async (room: Room & { taken: Taken }, file = X.file) => {
    const { w, taken } = room;
    const beside = file.replace('.json', '.contracts.json');

    expect(JSON.parse(await w.get(file))).toEqual(JSON.parse(taken.files[X.file]!));
    expect(JSON.parse(await w.get(beside))).toEqual(JSON.parse(taken.files[XC]!));
    const { nodes } = store().schema;

    await again(room);
    expect(store().schema.nodes).toEqual(nodes);
  };

  it('other contracts alone: they go into a copy that is told, the next edit loses nothing', async () => {
    const room = await stand(true);
    const { w, user, taken } = room;
    const theirs = OTHER(taken.files[XC]!);

    expect(theirs).not.toBe(taken.files[XC]);
    await w.put(XC, theirs);
    await user.click(barButton());
    await over(room);
    const [copy, ...more] = await copies(room);

    expect(more).toEqual([]);
    expect(await w.get(`schemas/${copy}`)).toBe(theirs);
    expect(document.body.textContent).toContain(copy);
    // the next edit of the contracts
    await toContracts();
    await ready();
    retitle('дальше');
    await ctrlS(user);
    await waitFor(async () => expect(await titleOf(w)).toBe('дальше'));
    await is('saved');
    expect(await copies(room)).toEqual([copy]);
    expect(await w.get(`schemas/${copy}`)).toBe(theirs);
  });

  it('contracts alone, equal to those of the window: they are not written, no copy', async () => {
    const room = await stand(true);
    const { w, tap, user, taken } = room;
    // the same value, other bytes: a file written anew would show
    const theirs = JSON.stringify(JSON.parse(taken.files[XC]!));

    expect(theirs).not.toBe(taken.files[XC]);
    await w.put(XC, theirs);
    tap.log = [];
    await user.click(barButton());
    await over(room);
    expect(await w.get(XC)).toBe(theirs);
    expect(tap.log.filter((c) => c.op.startsWith('write') && c.path.endsWith(XC))).toEqual([]);
    expect(await copies(room)).toEqual([]);
    await ours(room);
  });

  it.each(WAYS)('the entry and the contracts, x.json with merge marks: %s', async (how) => {
    const room = await stand(true);
    const { w, taken } = room;

    await putBack(w, taken);
    await w.put(X.file, DAMAGED);
    await press(room, how);
    await over(room);
    await ours(room);
  });

  it.each(WAYS)('no entry, x.json with merge marks and the contracts: %s', async (how) => {
    const room = await stand(true);
    const { w, taken } = room;
    const theirs = OTHER(taken.files[XC]!);

    await w.put(X.file, DAMAGED);
    await w.put(XC, theirs);
    await press(room, how);
    await over(room, 'schemas/x-2.json');
    expect(await w.get(X.file)).toBe(DAMAGED);
    expect(await w.get(XC)).toBe(theirs);
    expect(await copies(room)).toEqual([]);
    await ours(room, 'schemas/x-2.json');
  });

  it.each(WAYS)('no project.json, x.json with merge marks and the contracts: %s', async (how) => {
    const room = await stand(true);
    const { w, taken } = room;

    await w.put(X.file, DAMAGED);
    await w.put(XC, taken.files[XC]!);
    await w.remove('project.json');
    await press(room, how);
    await over(room);
    expect((await w.entries()).map((e) => e.name).sort()).toEqual(['Заказы', 'Оплата', 'Склады']);
    await ours(room);
  });
});

describe('FR-20: whose sheet lies there is asked of this very save and of the refused one (SSD-930)', () => {
  const copies = async ({ w }: Room) => (await w.names()).filter((n) => n.endsWith('.bak.json'));

  it('the save wrote the sheet, its repeat found it: other contracts beside it go into a copy', async () => {
    const room = await stand(true);
    const { w, tap, user, taken } = room;
    const theirs = OTHER(taken.files[XC]!);

    expect(theirs).not.toBe(taken.files[XC]);
    // the entry is back without the sheet, beside it lie other contracts
    await w.edit((all) => [...taken.entries, ...all]);
    await w.put(XC, theirs);
    const done: string[] = [];

    tap.before('readText', 'project.json', 2, async () => {
      expect(await w.has(X.file)).toBe(true);
      await w.edit((all) =>
        all.map((e) => (e.id === X.id ? { ...e, file: 'schemas/x2.json' } : e)),
      );
      done.push('another file');
    });
    tap.before('readText', 'project.json', 3, async () => {
      await w.edit((all) => all.filter((e) => e.id !== X.id));
      done.push('no entry');
    });
    await user.click(barButton());
    await over(room);
    expect(done).toEqual(['another file', 'no entry']);
    expect(JSON.parse(await w.get(X.file))).toEqual(JSON.parse(taken.files[X.file]!));
    expect(JSON.parse(await w.get(XC))).toEqual(JSON.parse(taken.files[XC]!));
    const [copy, ...more] = await copies(room);

    expect(more).toEqual([]);
    expect(await w.get(`schemas/${copy}`)).toBe(theirs);
    expect(document.body.textContent).toContain(copy);
    // the next edit of the contracts
    await toContracts();
    await ready();
    retitle('дальше');
    await ctrlS(user);
    await waitFor(async () => expect(await titleOf(w)).toBe('дальше'));
    await is('saved');
    expect(await copies(room)).toEqual([copy]);
    expect(await w.get(`schemas/${copy}`)).toBe(theirs);
  });

  it('the refused record remembers that the sheet lay there: the repeat leaves both files', async () => {
    const room = await stand(true);
    const { w, tap, user, taken } = room;

    // the first press wrote the sheet itself: what it says of the file must not outlive the second one
    tap.break('writeText', 'project.json');
    await user.click(barButton());
    await is('error');
    expect(JSON.parse(await w.get(X.file))).toEqual(JSON.parse(taken.files[X.file]!));
    expect(await w.has(XC)).toBe(false);
    // another program lays another sheet and other contracts there, without an entry
    const theirs = Object.entries(taken.files).map(([f, c]) => [f, OTHER(c)] as const);

    for (const [file, content] of theirs) {
      await w.put(file, content);
    }

    const lie = async (when: string) => {
      for (const [file, content] of theirs) {
        expect(await w.get(file), `${file} ${when}`).toBe(content);
      }

      expect(await copies(room), when).toEqual([]);
    };

    tap.log = [];
    await user.click(barButton());
    await waitFor(() =>
      expect(tap.log.some((c) => c.op === 'writeText' && c.path.endsWith('project.json'))).toBe(
        true,
      ),
    );
    await is('error');
    await settle();
    await lie('after the refusal');
    expect((await w.entries()).some((e) => e.id === X.id)).toBe(false);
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
    const { w, user, seen } = room;

    await takeOut(w, X);
    const x = move();

    down();
    await ctrlS(user);
    await is('saved');
    expect(await placeOf(w, X.file)).toBe(x);

    if (next === 'Y') {
      // the keyboard's way: the button of the mouse stays down
      fireEvent.click(opener(Y.name));
      await waitFor(() => expect(active()).toBe(Y.name));
    }

    move();
    await settle();
    expect(seen.windows).toEqual([]);

    return room;
  };

  it('the save of the open Y was refused: the window comes', async () => {
    const { tap, user, seen } = await waiting('Y');

    tap.break('writeText', Y.file);
    await ctrlS(user);
    await is('error');
    up();
    await comes();
    expect(status()).toBe('error');
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });
  it('the save of the open Y goes on: the window comes, at the latest when that write is over', async () => {
    const { w, tap, user, seen } = await waiting('Y');
    const gate = hold(tap, 'writeText', Y.file);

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
    await recorded(w);
  });
  it('the next save of X itself was refused: the window waits for a save that passes', async () => {
    const { tap, user, seen } = await waiting('X');

    tap.break('writeText', X.file);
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
