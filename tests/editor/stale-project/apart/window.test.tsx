// The «saved separately» window: when it comes, how many times, what it says.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Language } from '@/common/types/i18n/languages';
import { xOfFirstNode } from '@tests/editor/stale-project/observe';
import {
  DELETE,
  KEEP,
  PHRASE,
  REMOVED,
  TEXT,
  TITLE,
  SCHEMA_W,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  SCHEMA_Z,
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
  laySchemaW,
  learn,
  listed,
  move,
  nameField,
  openName,
  opener,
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
} from './room';
import type { Room } from './room';

afterEach(shut);

describe('X came back with edits: one window, the edits on the disk', () => {
  interface Row {
    what: string;
    autosave: boolean;
    isTaken?: boolean;
    file: string;
    open: string;
    act(room: Room): Promise<number | null>;
  }
  const ROWS: Row[] = [
    {
      what: 'moves a node and waits',
      autosave: true,
      file: SCHEMA_X.file,
      open: 'Заказы',
      act: async () => move(),
    },
    {
      what: 'moves a node and saves',
      autosave: false,
      file: SCHEMA_X.file,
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
      file: SCHEMA_X.file,
      open: 'Заказы',
      act: async () => {
        retitle('изменён');

        return null;
      },
    },
    {
      what: 'moves a node and waits, another schema lies at the path',
      autosave: true,
      isTaken: true,
      file: 'schemas/x-2.json',
      open: 'Заказы',
      act: async () => move(),
    },
    {
      what: 'moves a node and goes to Y at once',
      autosave: true,
      file: SCHEMA_X.file,
      open: 'Оплата',
      act: async ({ user }) => {
        const x = move();

        await user.click(opener('Оплата'));

        return x;
      },
    },
    {
      what: 'moves a node, goes to Y, then "Save"',
      autosave: false,
      file: SCHEMA_X.file,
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
      file: SCHEMA_X.file,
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
      file: SCHEMA_X.file,
      open: 'Заказы',
      act: async ({ user }) => {
        const x = move();

        await user.click(opener('Доставка'));

        return x;
      },
    },
  ];

  const titled = ROWS.map(
    (entry) => [`${entry.what} (autosave ${entry.autosave})`, entry] as const,
  );

  it.each(titled)('%s', async (_name, row) => {
    const room = await enter({ autosave: row.autosave });
    const isContractEdit = row.what.startsWith('edits a contract');

    if (isContractEdit) {
      await toContracts();
      await ready();
    }

    const isBoth = row.what.includes('Z, taken');
    const gone = isBoth ? [SCHEMA_X, SCHEMA_Z] : [SCHEMA_X];

    await takeOut(room.world, ...gone);
    const other = row.isTaken ? await laySchemaW(room.world) : null;
    const x = await row.act(room);
    const shown = await comes();

    expect(shown.textContent).toContain('«Заказы»');
    within(shown).getByRole('button', { name: DELETE.ru });
    within(shown).getByRole('button', { name: KEEP.ru });
    await recorded(room.world, row.file);

    if (x !== null) {
      expect(await xOfFirstNode(room.world, row.file)).toBe(x);
    }

    if (isContractEdit) {
      expect(await titleOf(room.world)).toBe('изменён');
    }

    if (other !== null) {
      expect(await room.world.get(SCHEMA_X.file)).toBe(other);
      await recorded(room.world, SCHEMA_W.file, { ...SCHEMA_X, id: SCHEMA_W.id });
    }

    if (!isContractEdit) {
      expect(active()).toBe(row.open);
    }

    expect(alerts()).toEqual(isBoth ? [`Не удалось открыть схему «Доставка». ${REMOVED}`] : []);
    await keep(room.user);
    await settle();
    expect(room.seen.most).toBe(1);
    expect(room.seen.windows).toHaveLength(1);
  });
});

describe('the text in three languages, the name letter for letter', () => {
  it.each<[Language, string]>([
    ['ru', 'Заказы'],
    ['en', '<b>Orders</b> {{name}}'],
    ['uk', 'Замовлення $t(common.delete)'],
  ])('%s: "%s"', async (language, name) => {
    const { world } = await enter({ language, seeds: [{ ...SCHEMA_X, name }, SCHEMA_Y] });

    await takeOut(world, SCHEMA_X);
    move();
    const shown = await comes();

    expect(shown.querySelector('h2')!.textContent).toBe(TITLE[language]);
    expect(said()).toBe(`${TEXT[language](name)} ${PHRASE[language]}`);
    expect(
      within(shown)
        .getAllByRole('button')
        .map((element) => element.textContent)
        .sort(),
    ).toEqual([DELETE[language], KEEP[language]].sort());
  });
});

describe('nothing was saved separately: no window and no bar', () => {
  it.each([
    ['only x.json is erased, the entry is there', 'file'],
    ['only the entry is gone, x.json is there', 'entry'],
    ['project.json is erased', 'manifest'],
    ['X was away, the bar stood, X is back', 'back'],
    ['nothing', 'nothing'],
  ])('%s', async (_, what) => {
    const { world, user, seen } = await enter();

    if (what === 'file') {
      await world.remove(SCHEMA_X.file);
    }

    if (what === 'entry') {
      await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    }

    if (what === 'manifest') {
      await world.remove('project.json');
    }

    if (what === 'back') {
      const taken = await takeOut(world, SCHEMA_X);

      await learn(user);
      await barComes();
      await putBack(world, taken);
    }

    const x = move();

    await placed(world, SCHEMA_X.file, x);
    await is('saved');
    await settle();
    await recorded(world);
    expect(listed()).toContain('Заказы');
    expect(seen.windows).toEqual([]);
    expect(bars()).toEqual([]);
    // The control: the same screen shows the window when X is really away
    await takeOut(world, SCHEMA_X);
    move();
    await comes();
  });
});

describe('the save passed not at once: one window, and only after it', () => {
  it.each([
    [1, 'project.json'],
    [3, 'project.json'],
    [1, SCHEMA_X.file],
    [1, CONTRACTS_PATH_X],
  ])('%s time(s) %s is refused', async (times, file) => {
    const { world, tap, user, seen } = await enter({ autosave: false });

    await toContracts();
    await ready();
    await takeOut(world, SCHEMA_X);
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
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
    expect(await titleOf(world)).toBe('цел');
    await recorded(world);
    await keep(user);
    move();
    await ctrlS(user);
    await is('saved');
    await settle();
    expect(seen.windows).toHaveLength(1);
  });
});

it('X was put back outside between the refusal and the repeat: no window, no bar', async () => {
  const { world, tap, user, seen } = await enter({ autosave: false });
  const taken = await takeOut(world, SCHEMA_X);

  failTimes(tap, { op: 'writeText', ends: 'project.json', times: 1 });
  const x = move();

  await save(user);
  await is('error');
  expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
  await putBack(world, taken);
  await save(user);
  await is('saved');
  await settle();
  expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
  await recorded(world);
  expect(seen.windows).toEqual([]);
  expect(bars()).toEqual([]);
});

describe('several returns: the windows come one by one', () => {
  it('X came back twice while the focus was in a field: one window', async () => {
    const { world, user, seen } = await enter();

    await takeOut(world, SCHEMA_X);
    move();
    await user.click(screen.getByTestId('create-schema'));
    await placedBack(world);
    await settle();
    await takeOut(world, SCHEMA_X);
    const x = move();

    await placed(world, SCHEMA_X.file, x);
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
    const { world, user, seen } = await enter();

    for (const count of [1, 2]) {
      await takeOut(world, SCHEMA_X);
      move();
      await comes();
      await keep(user);
      await settle();
      expect(seen.windows).toHaveLength(count);
    }
  });

  it('X came back on the way to Y, Y came back as well: "Заказы", then "Оплата"', async () => {
    const { world, user, seen } = await enter();

    await takeOut(world, SCHEMA_X);
    move();
    await select(user, 'Оплата');
    down();
    await is('saved');
    await takeOut(world, SCHEMA_Y);
    const y = move();

    await placed(world, SCHEMA_Y.file, y);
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
    const { world, user, seen } = await enter();

    await takeOut(world, SCHEMA_X);
    move();
    await comes();
    const x = move();

    await placed(world, SCHEMA_X.file, x);
    await is('saved');
    await settle();
    expect(apart()).not.toBeNull();
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });
});

describe('something happened to X while its window waited', () => {
  it('X was renamed: the window says the new name', async () => {
    const { world, user, seen } = await enter();

    await takeOut(world, SCHEMA_X);
    move();
    await openName(user, 'Заказы');
    await placedBack(world);
    await user.clear(nameField());
    await user.type(nameField(), 'Склад{Enter}');
    await comes();
    expect(said()).toContain(TEXT.ru('Склад'));
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });

  it('X was deleted: no window, X is nowhere', async () => {
    const { world, user, seen } = await enter();

    await takeOut(world, SCHEMA_X);
    move();
    await user.click(within(item('Заказы')).getByRole('button', { name: DELETE.ru }));
    await placedBack(world);
    await answer(user, 'Удалить');
    await waitFor(() => expect(listed()).toEqual(['Оплата', 'Доставка']));
    await settle();
    expect(seen.windows).toEqual([]);
    expect(await world.has(SCHEMA_X.file)).toBe(false);
    expect((await world.entries()).map((entry) => entry.id)).toEqual([SCHEMA_Y.id, SCHEMA_Z.id]);
  });

  it('X was taken away again: the bar and no window; one window after the next edit', async () => {
    const { world, user, seen } = await enter();

    await takeOut(world, SCHEMA_X);
    move();
    await openName(user, 'Доставка');
    await placedBack(world);
    await takeOut(world, SCHEMA_X);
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
async function placedBack(world: Room['world']) {
  await waitFor(
    async () =>
      expect((await world.entries()).some((entry) => entry.id === SCHEMA_X.id)).toBe(true),
    {
      timeout: 8000,
    },
  );
  await is('saved');
  await act(async () => undefined);
}
