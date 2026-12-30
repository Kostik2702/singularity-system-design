// SSD-835 (tester), S-1…S-7: the window «Схема сохранена отдельно»: when it comes, how many times, what it says.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DELETE,
  KEEP,
  PHRASE,
  REMOVED,
  TEXT,
  TITLE,
  W,
  X,
  XC,
  Y,
  Z,
  active,
  alerts,
  answer,
  apart,
  bars,
  barComes,
  comes,
  ctrlS,
  down,
  enter,
  failTimes,
  is,
  item,
  keep,
  layW,
  learn,
  listed,
  move,
  nameField,
  openName,
  opener,
  placeOf,
  placed,
  putBack,
  ready,
  recorded,
  retitle,
  said,
  save,
  select,
  settle,
  shut,
  store,
  takeOut,
  titleOf,
  toContracts,
  up,
} from './apart-room';
import type { Lang, Room } from './apart-room';

afterEach(shut);

describe('S-1: X came back with edits: one window, the edits on the disk', () => {
  type Row = {
    what: string;
    autosave: boolean;
    taken?: boolean;
    file: string;
    open: string;
    act(room: Room): Promise<number | null>;
  };
  const ROWS: Row[] = [
    {
      what: 'moves a node and waits',
      autosave: true,
      file: X.file,
      open: 'Заказы',
      act: async () => move(),
    },
    {
      what: 'moves a node and saves',
      autosave: false,
      file: X.file,
      open: 'Заказы',
      act: async ({ user }) => {
        const x = move();

        await save(user);

        return x;
      },
    },
    {
      what: 'edits a contract only',
      autosave: true,
      file: X.file,
      open: 'Заказы',
      act: async () => {
        retitle('изменён');

        return null;
      },
    },
    {
      what: 'moves a node and waits, another schema lies at the path',
      autosave: true,
      taken: true,
      file: 'schemas/x-2.json',
      open: 'Заказы',
      act: async () => move(),
    },
    {
      what: 'moves a node and goes to Y at once',
      autosave: true,
      file: X.file,
      open: 'Оплата',
      act: async ({ user }) => {
        const x = move();

        await user.click(opener('Оплата'));

        return x;
      },
    },
    {
      what: 'moves a node, goes to Y and answers «Сохранить»',
      autosave: false,
      file: X.file,
      open: 'Оплата',
      act: async ({ user }) => {
        const x = move();

        await user.click(opener('Оплата'));
        await user.click(await screen.findByTestId('leave-save'));

        return x;
      },
    },
    {
      what: 'moves a node and makes a schema at once',
      autosave: true,
      file: X.file,
      open: 'Новая',
      act: async ({ user }) => {
        const x = move();

        await user.click(screen.getByTestId('create-schema'));
        await user.clear(nameField());
        await user.type(nameField(), 'Новая{Enter}');

        return x;
      },
    },
    {
      what: 'moves a node and picks Z, taken away as well',
      autosave: true,
      file: X.file,
      open: 'Заказы',
      act: async ({ user }) => {
        const x = move();

        await user.click(opener('Доставка'));

        return x;
      },
    },
  ];

  it.each(ROWS)('$what (autosave $autosave)', async (row) => {
    const room = await enter({ autosave: row.autosave });
    const contracts = row.what.startsWith('edits a contract');

    if (contracts) {
      await toContracts();
      await ready();
    }

    const both = row.what.includes('Z, taken');

    await takeOut(room.w, X, ...(both ? [Z] : []));
    const other = row.taken ? await layW(room.w) : null;
    const x = await row.act(room);
    const shown = await comes();

    expect(shown.textContent).toContain('«Заказы»');
    within(shown).getByRole('button', { name: DELETE.ru });
    within(shown).getByRole('button', { name: KEEP.ru });
    await recorded(room.w, row.file);

    if (x !== null) {
      expect(await placeOf(room.w, row.file)).toBe(x);
    }

    if (contracts) {
      expect(await titleOf(room.w)).toBe('изменён');
    }

    if (other !== null) {
      expect(await room.w.get(X.file)).toBe(other);
      await recorded(room.w, W.file, { ...X, id: W.id });
    }

    if (!contracts) {
      expect(active()).toBe(row.open);
    }

    expect(alerts()).toEqual(both ? [`Не удалось открыть схему «Доставка». ${REMOVED}`] : []);
    await keep(room.user);
    await settle();
    expect(room.seen.most).toBe(1);
    expect(room.seen.windows).toHaveLength(1);
  });
});

describe('S-2: the text in three languages, the name letter for letter', () => {
  it.each<[Lang, string]>([
    ['ru', 'Заказы'],
    ['en', '<b>Orders</b> {{name}}'],
    ['uk', 'Замовлення $t(common.delete)'],
  ])('%s: %s', async (language, name) => {
    const { w } = await enter({ language, seeds: [{ ...X, name }, Y] });

    await takeOut(w, X);
    move();
    const shown = await comes();

    expect(shown.querySelector('h2')!.textContent).toBe(TITLE[language]);
    expect(said()).toBe(`${TEXT[language](name)} ${PHRASE[language]}`);
    expect(
      within(shown)
        .getAllByRole('button')
        .map((b) => b.textContent)
        .sort(),
    ).toEqual([DELETE[language], KEEP[language]].sort());
  });
});

describe('S-3: nothing was saved separately: no window and no bar', () => {
  it.each([
    ['only x.json is erased, the entry is there', 'file'],
    ['only the entry is gone, x.json is there', 'entry'],
    ['project.json is erased', 'manifest'],
    ['X was away, the bar stood, X is back', 'back'],
    ['nothing', 'nothing'],
  ])('%s', async (_, what) => {
    const { w, user, seen } = await enter();

    if (what === 'file') {
      await w.remove(X.file);
    }

    if (what === 'entry') {
      await w.edit((all) => all.filter((e) => e.id !== X.id));
    }

    if (what === 'manifest') {
      await w.remove('project.json');
    }

    if (what === 'back') {
      const taken = await takeOut(w, X);

      await learn(user);
      await barComes();
      await putBack(w, taken);
    }

    const x = move();

    await placed(w, X.file, x);
    await is('saved');
    await settle();
    await recorded(w);
    expect(listed()).toContain('Заказы');
    expect(seen.windows).toEqual([]);
    expect(bars()).toEqual([]);
    // the control: the same screen shows the window when X is really away
    await takeOut(w, X);
    move();
    await comes();
  });
});

describe('S-4: the save passed not at once: one window, and only after it', () => {
  it.each([
    [1, 'project.json'],
    [3, 'project.json'],
    [1, X.file],
    [1, XC],
  ])('%s time(s) %s is refused', async (times, file) => {
    const { w, tap, user, seen } = await enter({ autosave: false });

    await toContracts();
    await ready();
    await takeOut(w, X);
    tap.break('writeText', file);
    const x = move();

    retitle('цел');

    for (let i = 0; i < times; i += 1) {
      await ctrlS(user);
      await is('error');
      await settle();
      expect(seen.windows).toEqual([]);
      expect(store().hasUnsavedSchema || store().hasUnsavedContracts).toBe(true);
    }

    tap.mend();
    await ctrlS(user);
    await comes();
    expect(await placeOf(w, X.file)).toBe(x);
    expect(await titleOf(w)).toBe('цел');
    await recorded(w);
    await keep(user);
    move();
    await ctrlS(user);
    await is('saved');
    await settle();
    expect(seen.windows).toHaveLength(1);
  });
});

it('S-5: X was put back outside between the refusal and the repeat: no window, no bar', async () => {
  const { w, tap, user, seen } = await enter({ autosave: false });
  const taken = await takeOut(w, X);

  failTimes(tap, 'writeText', 'project.json', 1);
  const x = move();

  await save(user);
  await is('error');
  expect(await placeOf(w, X.file)).toBe(x);
  await putBack(w, taken);
  await save(user);
  await is('saved');
  await settle();
  expect(await placeOf(w, X.file)).toBe(x);
  await recorded(w);
  expect(seen.windows).toEqual([]);
  expect(bars()).toEqual([]);
});

describe('S-6: several returns: the windows come one by one', () => {
  it('X came back twice while the focus was in a field: one window', async () => {
    const { w, user, seen } = await enter();

    await takeOut(w, X);
    move();
    await user.click(screen.getByTestId('create-schema'));
    await placedBack(w);
    await settle();
    await takeOut(w, X);
    const x = move();

    await placed(w, X.file, x);
    await is('saved');
    await settle();
    expect(seen.windows).toEqual([]);
    await user.keyboard('{Escape}');
    await comes();
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });

  it('X came back, the window was closed, X came back again: two windows', async () => {
    const { w, user, seen } = await enter();

    for (const count of [1, 2]) {
      await takeOut(w, X);
      move();
      await comes();
      await keep(user);
      await settle();
      expect(seen.windows).toHaveLength(count);
    }
  });

  it('X came back on the way to Y, Y came back as well: «Заказы», then «Оплата»', async () => {
    const { w, user, seen } = await enter();

    await takeOut(w, X);
    move();
    await select(user, 'Оплата');
    down();
    await is('saved');
    await takeOut(w, Y);
    const y = move();

    await placed(w, Y.file, y);
    await is('saved');
    await settle();
    expect(seen.windows).toEqual([]);
    up();
    await comes();
    expect(said()).toContain('«Заказы»');
    await keep(user);
    await comes();
    expect(said()).toContain('«Оплата»');
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(2);
    expect(seen.most).toBe(1);
  });

  it('more edits of X are written under the open window: still one', async () => {
    const { w, user, seen } = await enter();

    await takeOut(w, X);
    move();
    await comes();
    const x = move();

    await placed(w, X.file, x);
    await is('saved');
    await settle();
    expect(apart()).not.toBeNull();
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });
});

describe('S-7: something happened to X while its window waited', () => {
  it('X was renamed: the window says the new name', async () => {
    const { w, user, seen } = await enter();

    await takeOut(w, X);
    move();
    await openName(user, 'Заказы');
    await placedBack(w);
    await user.clear(nameField());
    await user.type(nameField(), 'Склад{Enter}');
    await comes();
    expect(said()).toContain(TEXT.ru('Склад'));
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });

  it('X was deleted: no window, X is nowhere', async () => {
    const { w, user, seen } = await enter();

    await takeOut(w, X);
    move();
    await user.click(within(item('Заказы')).getByRole('button', { name: DELETE.ru }));
    await placedBack(w);
    await answer(user, 'Удалить');
    await waitFor(() => expect(listed()).toEqual(['Оплата', 'Доставка']));
    await settle();
    expect(seen.windows).toEqual([]);
    expect(await w.has(X.file)).toBe(false);
    expect((await w.entries()).map((e) => e.id)).toEqual([Y.id, Z.id]);
  });

  it('X was taken away again: the bar and no window; one window after the next edit', async () => {
    const { w, user, seen } = await enter();

    await takeOut(w, X);
    move();
    await openName(user, 'Доставка');
    await placedBack(w);
    await takeOut(w, X);
    await user.clear(nameField());
    await user.type(nameField(), 'Склады{Enter}');
    await barComes();
    await settle();
    expect(seen.windows).toEqual([]);
    move();
    await comes();
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
    expect(bars()).toEqual([]);
  });
});

/** X lies on the disk again, written by this window, and nothing is unsaved. */
async function placedBack(w: Room['w']) {
  await waitFor(async () => expect((await w.entries()).some((e) => e.id === X.id)).toBe(true), {
    timeout: 8000,
  });
  await is('saved');
  await act(async () => undefined);
}
