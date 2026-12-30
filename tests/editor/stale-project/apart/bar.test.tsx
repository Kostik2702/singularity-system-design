// The yellow bar of the open schema that was taken out of the project.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { xOfFirstNode } from '@tests/editor/stale-project/observe';
import {
  barText,
  REMOVED,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  SCHEMA_Z,
  alerts,
  answer,
  apart,
  bar,
  barButton,
  barComes,
  barCross,
  barGoes,
  bars,
  comes,
  ctrlS,
  enter,
  hold,
  is,
  item,
  keep,
  learn,
  listed,
  move,
  nameField,
  opener,
  placed,
  putBack,
  ready,
  recorded,
  rename,
  retitle,
  save,
  select,
  settle,
  shut,
  store,
  takeOut,
  said,
  TEXT,
  titleOf,
  toContracts,
  toSheet,
} from './room';
import type { Room, Taken } from './room';

afterEach(shut);

function crossOf(part: string) {
  return within(
    screen.getAllByRole('alert').find((one) => one.textContent!.includes(part))!,
  ).getByRole('button', { name: 'Закрыть' });
}

async function expectBarOverLostX(world: Room['world']) {
  expect(bar().querySelector('span')!.textContent).toBe(barText('Заказы'));
  expect(barButton()).toBeDefined();
  expect(barCross()).toBeDefined();
  expect(item('Заказы').dataset['active']).toBe('true');
  expect(await world.has(SCHEMA_X.file)).toBe(false);
  expect(await world.has(CONTRACTS_PATH_X)).toBe(false);
}

describe('S-8: the open X without edits is gone: one bar', () => {
  it.each<[string, (room: Room) => Promise<unknown>]>([
    ['Z was renamed', ({ user }) => learn(user)],
    [
      'Z was deleted',
      async ({ user }) => {
        await user.click(within(item('Доставка')).getByRole('button', { name: 'Удалить схему' }));
        await answer(user, 'Удалить');
      },
    ],
    [
      'the rename of X was refused',
      async ({ user }) => {
        await rename(user, 'Заказы', 'Иначе');
        await waitFor(() =>
          expect(alerts()).toEqual([`Не удалось переименовать схему. ${REMOVED}`]),
        );
        await user.click(nameField());
        await user.keyboard('{Escape}');
      },
    ],
    [
      'Z, taken away with X, was refused',
      async ({ user, world }) => {
        await takeOut(world, SCHEMA_Z);
        await user.click(opener('Доставка'));
        await waitFor(() =>
          expect(alerts()).toEqual([`Не удалось открыть схему «Доставка». ${REMOVED}`]),
        );
      },
    ],
  ])('%s', async (what, trigger) => {
    const room = await enter();
    const { world, user, seen } = room;

    await takeOut(world, SCHEMA_X);
    await trigger(room);
    await barComes();
    await expectBarOverLostX(world);
    // One more write: Z, or Y when Z is not there any more
    const last = listed().findLast((name) => name !== SCHEMA_X.name)!;

    await rename(user, last, 'Ещё раз');
    await waitFor(() => expect(listed()).toContain('Ещё раз'));
    await settle();
    expect(bars()).toHaveLength(1);
    expect(seen).toMatchObject({ windows: [], bar: '+' });
    expect(await world.has(SCHEMA_X.file)).toBe(false);
    expect(what).toBeTruthy();
  });

  it('«Начать заново» was refused in the contracts view', async () => {
    const {
      world: stage,
      user,
      seen,
    } = await enter({ prepare: (world) => world.put(CONTRACTS_PATH_X, '<<<<<<< HEAD') });

    await toContracts();
    await screen.findByTestId('contracts-block-text');
    await takeOut(stage, SCHEMA_X);
    await user.click(screen.getByRole('button', { name: 'Начать заново' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Начать заново' }),
    );
    await barComes();
    expect(bar().querySelector('span')!.textContent).toBe(barText('Заказы'));
    expect(barButton()).toBeDefined();
    expect(barCross()).toBeDefined();
    expect(await stage.has(SCHEMA_X.file)).toBe(false);
    await toSheet(user);
    await learn(user);
    await settle();
    expect(bars()).toHaveLength(1);
    expect(seen.windows).toEqual([]);
    expect(listed()).toContain('Заказы');
  });
});

describe('S-9: the bar, the edits and the automatic save', () => {
  const stand = async (autosave: boolean) => {
    const room = await enter({ autosave });

    await takeOut(room.world, SCHEMA_X);
    await learn(room.user);
    await barComes();

    return room;
  };

  it('off: X is edited: the bar stands, no window, X is not on the disk', async () => {
    const { world, seen } = await stand(false);

    move();
    await settle();
    expect(seen).toMatchObject({ windows: [], bar: '+' });
    expect(await world.has(SCHEMA_X.file)).toBe(false);
  });

  it('off: X is edited and the edit undone: the bar never went', async () => {
    const { user, seen } = await stand(false);

    move();
    await is('dirty');
    await user.click(screen.getByTestId('btn-undo'));
    await is('saved');
    await settle();
    expect(seen.bar).toBe('+');
  });

  it('off: X is edited and the automatic save is turned on: no bar, one window', async () => {
    const { world, user, seen } = await stand(false);
    const x = move();

    await user.click(screen.getByTestId('autosave-switch'));
    await barGoes();
    await placed(world, SCHEMA_X.file, x);
    await comes();
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
    expect(seen.bar).toBe('+-');
  });

  it('on: X is edited: the bar goes at once, then one window, and the bar is not back', async () => {
    const { world, user, seen } = await stand(true);
    const x = move();

    expect(bars()).toEqual([]);
    await placed(world, SCHEMA_X.file, x);
    await comes();
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
    expect(seen.bar).toBe('+-');
  });
});

describe('S-10: the bar goes when it is not true any more', () => {
  const stand = async () => {
    const room = await enter({ autosave: false });
    const taken = await takeOut(room.world, SCHEMA_X);

    await learn(room.user);
    await barComes();

    return { ...room, taken };
  };

  it('X is back outside, Z renamed: no bar, x.json is as it was put', async () => {
    const { world, user, taken, seen } = await stand();

    await putBack(world, taken);
    await learn(user, 'Опять');
    await barGoes();
    await settle();

    for (const [file, content] of Object.entries(taken.files)) {
      expect(await world.get(file)).toBe(content);
    }

    expect(seen).toMatchObject({ windows: [], bar: '+-' });
  });

  it('Y is opened: no bar, X is not in the list, nobody asked', async () => {
    const { world, user, seen } = await stand();

    await select(user, 'Оплата');
    await settle();
    expect(bars()).toEqual([]);
    expect(listed()).toEqual(['Оплата', 'Склады']);
    expect(seen).toMatchObject({ windows: [], most: 0 });
    expect(await world.has(SCHEMA_X.file)).toBe(false);
  });

  it('closed by its cross, Z renamed: no bar', async () => {
    const { user, seen } = await stand();

    await user.click(barCross());
    await learn(user, 'Опять');
    await settle();
    expect(seen.bar).toBe('+-');
    expect(listed()).toContain('Заказы');
  });

  it('closed, X back, Z renamed, X away again, Z renamed: the bar is there', async () => {
    const { world, user, taken } = await stand();

    await user.click(barCross());
    await putBack(world, taken);
    await learn(user, 'Раз');
    await settle();
    expect(bars()).toEqual([]);
    await takeOut(world, SCHEMA_X);
    await learn(user, 'Два');
    await barComes();
  });
});

describe('S-11: the bar and the other messages stand side by side', () => {
  it('the rename of X was refused', async () => {
    const { world, user } = await enter();

    await takeOut(world, SCHEMA_X);
    await learn(user);
    await barComes();
    await rename(user, 'Заказы', 'Иначе');
    await waitFor(() => expect(alerts()).toEqual([`Не удалось переименовать схему. ${REMOVED}`]));
    expect(bars()).toHaveLength(1);
    // The yellow one stands above the red one
    const red = screen.getByRole('alert');

    expect(bar().compareDocumentPosition(red)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await user.click(nameField());
    await user.keyboard('{Escape}');
    await user.click(crossOf('переименовать'));
    expect(alerts()).toEqual([]);
    expect(bars()).toHaveLength(1);
  });

  it('«Сохранить схему» was refused: neither wipes the other', async () => {
    const { world, tap, user } = await enter();

    await takeOut(world, SCHEMA_X);
    await learn(user);
    await barComes();
    tap.break('writeText', SCHEMA_X.file);
    await user.click(barButton());
    await is('error');
    await waitFor(() => expect(alerts().join()).toContain('Не удалось сохранить схему.'));
    expect(bars()).toHaveLength(1);
    await user.click(barCross());
    expect(bars()).toEqual([]);
    expect(alerts().join()).toContain('Не удалось сохранить схему.');
  });

  it('two entries of one file, the lost schema and a refused save: from the top down in this order', async () => {
    const twin = { id: 'sch_twin', name: 'Двойник', file: SCHEMA_Z.file };
    const { world, tap, user } = await enter({
      prepare: (disk) => disk.edit((all) => [...all, twin]),
    });

    const kindsOf = (one: string) => {
      if (one.includes('z.json')) {
        return ['shared'];
      }

      if (/исчезнет, если уйти/.test(one)) {
        return ['lost'];
      }

      if (one.includes('Не удалось сохранить схему.')) {
        return ['save'];
      }

      return [];
    };

    const said = () =>
      [...document.querySelectorAll<HTMLElement>('[role=status],[role=alert]')]
        .filter((one) => !one.closest('[hidden]'))
        .map((one) => one.textContent!)
        .flatMap(kindsOf);

    expect(said()).toEqual(['shared']);
    await takeOut(world, SCHEMA_X);
    await rename(user, 'Оплата', 'Счета');
    await barComes();
    expect(said()).toEqual(['shared', 'lost']);
    tap.break('writeText', SCHEMA_X.file);
    await user.click(barButton());
    await is('error');
    await waitFor(() => expect(said()).toEqual(['shared', 'lost', 'save']));
    await user.click(barCross());
    expect(said()).toEqual(['shared', 'save']);
  });

  it('the setting of the automatic save was not written', async () => {
    const { world, tap, user } = await enter();

    await takeOut(world, SCHEMA_X);
    await learn(user);
    await barComes();
    tap.break('writeText', 'settings.json');
    await user.click(screen.getByTestId('autosave-switch'));
    await waitFor(() => expect(alerts().join()).toContain('Не удалось сохранить настройки.'));
    expect(bars()).toHaveLength(1);
    await user.click(crossOf('настройки'));
    expect(alerts()).toEqual([]);
    expect(bars()).toHaveLength(1);
  });
});

// The rows with loaded contracts and no edit are in `session.test.ts`: the contracts view has no list to act on
describe('S-12: «Сохранить схему» brings X back with no window', () => {
  it.each([
    { contracts: 'not opened', edit: false, autosave: false },
    { contracts: 'loaded', edit: true, autosave: false },
  ])('contracts $contracts, an edit $edit, autosave $autosave', async (row) => {
    const { world, user, seen } = await enter({ autosave: row.autosave });
    const isLoaded = row.contracts === 'loaded';
    let x: number | null = null;

    if (isLoaded) {
      await toContracts();
      await ready();
      retitle('загружен');
      await toSheet(user);
    }

    await takeOut(world, SCHEMA_X);

    if (row.edit) {
      x = move();
    }

    await learn(user);
    await barComes();
    await user.click(barButton());
    await barGoes();
    await is('saved');
    await settle();
    await recorded(world);
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(
      x ?? store().schema.layout.nodes['n_1']!.x,
    );

    const expectedTitle = () => {
      if (!isLoaded) {
        return null;
      }

      return row.edit ? 'загружен' : '';
    };

    expect(await titleOf(world)).toBe(expectedTitle());
    expect(seen.windows).toEqual([]);
    // The next loss is told as usual
    await takeOut(world, SCHEMA_X);
    move();

    if (!row.autosave) {
      await ctrlS(user);
    }

    await comes();
  });
});

describe('S-13: «Сохранить схему»: a refusal, a repeat, a double press', () => {
  const stand = async () => {
    const room = await enter({ autosave: false });

    await takeOut(room.world, SCHEMA_X);
    await learn(room.user);
    await barComes();

    return room;
  };

  it.each(['nothing', 'the button', 'Ctrl+S'])('project.json refused, then %s', async (then) => {
    const { world, tap, user, seen } = await stand();

    tap.break('writeText', 'project.json');
    await user.click(barButton());
    await is('error');
    await settle();
    expect(bars()).toHaveLength(1);
    tap.mend();

    if (then !== 'nothing') {
      if (then === 'the button') {
        await user.click(barButton());
      } else {
        await ctrlS(user);
      }

      await barGoes();
      await is('saved');
      await recorded(world);
      expect(await world.has(SCHEMA_X.file)).toBe(true);
    }

    await settle();
    expect(seen.windows).toEqual([]);

    // The control: a loss after it with an edit is told
    if (then === 'nothing') {
      return;
    }

    await takeOut(world, SCHEMA_X);
    move();
    await save(user);
    await comes();
  });

  it('pressed twice while the write is held for 300 ms: one write, one entry', async () => {
    const { world, tap, user, seen } = await stand();

    tap.log = [];
    const gate = hold(tap, 'writeText', SCHEMA_X.file);
    const button = barButton();

    await user.click(button);
    await waitFor(() => expect(gate.reached()).toBe(true));
    await user.click(button);
    await new Promise((done) => setTimeout(done, 300));
    expect(bars()).toHaveLength(1);
    await gate.release();
    await barGoes();
    await is('saved');
    await settle();
    expect(
      tap.log.filter((call) => call.op === 'writeText' && call.path.endsWith('x.json')),
    ).toHaveLength(1);
    expect((await world.names()).filter((name) => name.startsWith('x'))).toEqual(['x.json']);
    await recorded(world);
    expect(seen.windows).toEqual([]);
  });
});

describe('S-38: «Сохранить схему» when X is on the disk again', () => {
  const toDiskContent = (content: string) =>
    content.replaceAll('Billing', 'С диска').replaceAll('/of/', '/disk/');
  const stand = async (shouldEdit: boolean): Promise<Room & { taken: Taken; x: number | null }> => {
    const room = await enter({ autosave: false });
    const taken = await takeOut(room.world, SCHEMA_X);

    await learn(room.user);
    await barComes();
    const x = shouldEdit ? move() : null;

    await putBack(room.world, taken, toDiskContent);

    return { ...room, taken, x };
  };

  it.each(['the button', 'Ctrl+S'])('no edits, %s: the files stay as they lie', async (how) => {
    const { world, user, taken, seen } = await stand(false);

    if (how === 'Ctrl+S') {
      await ctrlS(user);
    } else {
      await user.click(barButton());
    }

    await barGoes();
    await settle();

    for (const [file, content] of Object.entries(taken.files)) {
      expect(toDiskContent(content)).not.toBe(content);
      expect(await world.get(file)).toBe(toDiskContent(content));
    }

    await recorded(world);
    expect(seen.windows).toEqual([]);
  });

  it('an edit of X: the usual save', async () => {
    const { world, user, x, seen } = await stand(true);

    await user.click(barButton());
    await barGoes();
    await is('saved');
    await settle();
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
    await recorded(world);
    expect(seen.windows).toEqual([]);
  });
});

describe('S-39: while the bar stands the usual save is its button', () => {
  it.each([
    [true, 'Ctrl+S'],
    [false, 'Ctrl+S'],
    [false, 'the button of the header'],
  ])('autosave %s, %s', async (autosave, how) => {
    const { world, user, seen } = await enter({ autosave });

    await takeOut(world, SCHEMA_X);
    await learn(user);
    await barComes();

    if (how === 'Ctrl+S') {
      await ctrlS(user);
    } else {
      expect(screen.getByTestId<HTMLButtonElement>('btn-save').disabled).toBe(false);
      await save(user);
    }

    await barGoes();
    await is('saved');
    await settle();
    await recorded(world);
    expect(await world.has(SCHEMA_X.file)).toBe(true);
    expect(seen.windows).toEqual([]);
    expect(apart()).toBeNull();
    expect(listed()).toContain(SCHEMA_Y.name);
  });

  // The contracts are an edit too: the usual save is not the button of the bar, the return is told
  it.each(['Ctrl+S', 'the button of the header'])('only the contracts edited, %s', async (how) => {
    const { world, user } = await enter({ autosave: false });

    // Before X is gone: entered anew afterwards, its contracts are missing
    await toContracts();
    await ready();
    retitle('дальше');
    await toSheet(user);
    await takeOut(world, SCHEMA_X);
    await learn(user);
    await barComes();

    if (how === 'Ctrl+S') {
      await ctrlS(user);
    } else {
      await save(user);
    }

    await comes();
    expect(said()).toBe(TEXT.ru(SCHEMA_X.name));
    await barGoes();
    await is('saved');
    await recorded(world);
    expect(await world.has(SCHEMA_X.file)).toBe(true);
    expect(await titleOf(world)).toBe('дальше');
  });
});
