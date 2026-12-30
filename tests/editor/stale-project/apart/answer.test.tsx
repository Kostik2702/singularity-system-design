// The answers of the «saved separately» window, its second phrase, and the ways out of the project.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { xOfFirstNode } from '@tests/editor/stale-project/observe';
import {
  DELETE,
  PHRASE,
  TWIN,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  SCHEMA_Z,
  active,
  alerts,
  answer,
  apart,
  askDelete,
  bars,
  comes,
  ctrlS,
  down,
  enter,
  hold,
  is,
  keep,
  laySchemaW,
  listed,
  move,
  opener,
  placed,
  question,
  ready,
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
  toSheet,
  up,
} from './room';
import type { Taken } from './room';

afterEach(shut);

type Entered = Awaited<ReturnType<typeof enter>>;

async function leaveOrSave(user: Entered['user'], open: unknown) {
  if (open !== 'Y') {
    await ctrlS(user);
    await is('saved');

    return;
  }

  fireEvent.click(opener('Оплата'));
  fireEvent.click(await screen.findByTestId('leave-save'));
  await waitFor(() => expect(active()).toBe('Оплата'));
}

async function expectQuestionAboutX(world: Entered['world'], asked: HTMLElement) {
  expect(apart()).toBeNull();
  // X came back to the end of the list: the place is the one in project.json
  const at = (await world.entries()).findIndex((entry) => entry.id === SCHEMA_X.id) + 1;

  expect(asked.textContent).toContain('«Заказы»');
  expect(asked.textContent).toContain(`${at} из 4`);
  expect(await world.has(SCHEMA_X.file)).toBe(true);
}

async function expectOnlyXDeleted(world: Entered['world'], twin: string) {
  expect((await world.entries()).map((entry) => entry.id).sort()).toEqual(
    [TWIN.id, SCHEMA_Y.id, SCHEMA_Z.id].sort(),
  );
  expect(await world.has(CONTRACTS_PATH_X)).toBe(false);
  expect(await world.get(TWIN.file)).toBe(twin);
  expect(alerts()).toEqual([]);
}

/** Y stays open with its own unsaved move, in the view it was in. */
function expectOpenY(y: number | null, hasContracts: boolean) {
  expect(store().schema.id).toBe(SCHEMA_Y.id);
  expect(store().schema.layout.nodes['n_1']!.x).toBe(y);
  expect(store().hasUnsavedSchema).toBe(true);
  expect(screen.queryAllByRole('button', { name: 'К схеме' }).length > 0).toBe(hasContracts);
}

describe('S-28: «Удалить схему» asks and deletes X itself, not its namesake', () => {
  it.each([
    ['the sheet of X', 'X', false],
    ['the contracts of X', 'X', true],
    ['the sheet of Y', 'Y', false],
    ['the contracts of Y', 'Y', true],
  ])('%s', async (_, open, hasContracts) => {
    const { world, user, seen } = await enter({
      autosave: false,
      seeds: [SCHEMA_X, TWIN, SCHEMA_Y, SCHEMA_Z],
    });
    const twin = await world.get(TWIN.file);

    await takeOut(world, SCHEMA_X);
    move();
    down();
    await leaveOrSave(user, open);

    if (hasContracts) {
      await toContracts();
    }

    const y = open === 'Y' ? move() : null;

    up();
    await comes();
    await askDelete(user);
    const asked = await question();

    await expectQuestionAboutX(world, asked);
    await answer(user, 'Удалить');
    await waitFor(async () => expect(await world.has(SCHEMA_X.file)).toBe(false));
    await settle();
    await expectOnlyXDeleted(world, twin);

    if (open === 'Y') {
      expectOpenY(y, hasContracts);
    } else {
      expect(store().schema.id).not.toBe(SCHEMA_X.id);
      expect(screen.queryByTestId('title-block')).not.toBeNull();
    }

    expect(seen.windows).toHaveLength(1);
    expect(seen.most).toBe(1);
  });
});

async function endQuestion(user: Entered['user'], how: string) {
  if (how === 'Esc') {
    await user.keyboard('{Escape}');

    return;
  }

  await answer(user, how === 'refused' ? 'Удалить' : how);
}

function expectAfterQuestion(how: string) {
  if (how === 'refused') {
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toMatch(/^Не удалось удалить схему\. ./);
  } else {
    expect(document.activeElement).toBe(opener('Доставка'));
    expect(alerts()).toEqual([]);
  }
}

describe('S-29: the deletion did not happen', () => {
  it.each(['Отмена', 'Esc', 'refused'])('%s', async (how) => {
    const { world, tap, user, seen } = await enter();

    await takeOut(world, SCHEMA_X);
    opener('Доставка').focus();
    const x = move();

    await comes();
    await askDelete(user);
    await question();

    if (how === 'refused') {
      tap.break('writeText', 'project.json');
    }

    await endQuestion(user, how);
    await settle();
    await settle();
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(listed()).toContain('Заказы');
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
    expect((await world.entries()).some((entry) => entry.id === SCHEMA_X.id)).toBe(true);

    expectAfterQuestion(how);

    expect(seen.windows).toHaveLength(1);
  });
});

/** The contracts of X as they were before it is taken: none, not opened, opened and left, or edited. */
async function enterAsWas(was: string) {
  const schemaX = was === 'none' ? { ...SCHEMA_X, hasContracts: false } : SCHEMA_X;
  const entered = await enter({ seeds: [schemaX, SCHEMA_Y, SCHEMA_Z] });

  if (was !== 'edited' && was !== 'opened and left') {
    return entered;
  }

  await toContracts();
  await ready();

  if (was === 'edited') {
    retitle('правлен');
  }

  await is(was === 'edited' ? 'dirty' : 'saved');
  await toSheet(entered.user);

  return entered;
}

async function layLeft(world: Entered['world'], left: string, taken: Taken) {
  if (left.startsWith('contracts')) {
    await world.put(CONTRACTS_PATH_X, taken.files[CONTRACTS_PATH_X]!);
  }

  if (left.endsWith('W')) {
    await laySchemaW(world);
  }
}

describe('S-30: the phrase about the contracts is what the view then shows', () => {
  it.each([
    { was: 'not opened', left: 'nothing', phrase: true, view: 'blocked' },
    { was: 'edited', left: 'nothing', phrase: false, view: 'правлен' },
    { was: 'opened and left', left: 'nothing', phrase: true, view: 'blocked' },
    { was: 'not opened', left: 'contracts', phrase: false, view: '' },
    { was: 'not opened', left: 'contracts and W', phrase: true, view: 'blocked' },
    { was: 'none', left: 'nothing', phrase: false, view: 'none' },
  ])('contracts $was, left on the disk: $left', async ({ was, left, phrase, view }) => {
    const { world, user } = await enterAsWas(was);

    const taken = await takeOut(world, SCHEMA_X);

    await layLeft(world, left, taken);

    move();
    await comes();
    expect(said().includes(PHRASE.ru)).toBe(phrase);
    await keep(user);
    await toContracts();

    if (view === 'blocked') {
      const text = (await screen.findByTestId('contracts-block-text')).textContent!;

      expect(text).toMatch(/нет|не найден/i);
    } else {
      await ready();
      expect(screen.queryByTestId('contracts-block-text')).toBeNull();
      const phase = store().contracts as unknown as { doc: { edges: Record<string, object[]> } };
      const mine = phase.doc.edges['e_1'] ?? [];

      if (view === 'none') {
        expect(mine).toEqual([]);
      } else {
        expect(mine).toHaveLength(1);
        expect((mine[0] as { title?: string }).title ?? '').toBe(view);
      }
    }
  });
});

describe('S-31: the way out of the project and the close: no message', () => {
  const again = async (world: Awaited<ReturnType<typeof enter>>['world'], x: number) => {
    shut();
    const { seen } = await enter({ world });

    expect(listed()).toContain('Заказы');
    await settle();
    expect(seen).toMatchObject({ windows: [], bar: '' });
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
  };

  it.each([true, false])('to the projects, autosave %s', async (autosave) => {
    const { world, user, seen } = await enter({ autosave });

    await takeOut(world, SCHEMA_X);
    const x = move();

    await user.click(screen.getByTestId('btn-back'));

    if (!autosave) {
      await user.click(await screen.findByTestId('leave-save'));
    }

    await screen.findByTestId('project-row');
    await settle();
    expect(seen).toMatchObject({ windows: [], most: autosave ? 0 : 1 });
    await again(world, x);
  });

  it.each([
    { autosave: true, how: 'at once' },
    { autosave: false, how: '«Сохранить»' },
    { autosave: true, how: 'waiting in the name field' },
    { autosave: true, how: 'the window of X is open' },
  ])('the window is closed: $how, autosave $autosave', async ({ autosave, how }) => {
    const room = await enter({ autosave });
    const { world, user, seen } = room;

    await takeOut(world, SCHEMA_X);
    const x = move();

    if (how.startsWith('waiting')) {
      await user.click(screen.getByTestId('create-schema'));
      await placed(world, SCHEMA_X.file, x);
      await is('saved');
    }

    if (how.startsWith('the window')) {
      await comes();
    }

    const before = seen.windows.length;
    const { done, stopped } = room.close();

    if (!autosave) {
      const ask = await screen.findByTestId('close-guard-save');

      await settle();
      expect(seen.windows).toHaveLength(before);
      await user.click(ask);
    }

    await done;
    expect(stopped()).toBe(false);

    // The field lets go with the window: nothing comes up over it
    if (how.startsWith('waiting')) {
      await user.keyboard('{Escape}');
    }

    await settle();
    expect(seen.windows).toHaveLength(before);
    await again(world, x);
  });
});

describe('S-32: the close was cancelled: the message comes', () => {
  it('the contracts were refused, «Отмена», then «Сохранить» in the header', async () => {
    const room = await enter({ autosave: false });
    const { world, tap, user, seen } = room;

    await toContracts();
    await ready();
    retitle('правка');
    await toSheet(user);
    await takeOut(world, SCHEMA_X);
    const x = move();
    const { done, stopped } = room.close();

    tap.break('writeText', CONTRACTS_PATH_X);
    await user.click(await screen.findByTestId('close-guard-save'));
    await waitFor(() =>
      expect(screen.getByRole('dialog').textContent).toContain(
        'Не удалось сохранить контракты схемы.',
      ),
    );
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
    await settle();
    expect(seen.windows).toEqual([]);
    await user.click(screen.getByTestId('close-guard-cancel'));
    await done;
    expect(stopped()).toBe(true);
    await settle();
    expect(seen.windows).toEqual([]);
    tap.mend();
    await save(user);
    await comes();
    expect(await titleOf(world)).toBe('правка');
    await keep(user);
    // The sheet is not frozen
    const next = move();

    await save(user);
    await placed(world, SCHEMA_X.file, next);
    await settle();
    expect(seen.windows).toHaveLength(1);
    expect(seen.most).toBe(1);
  });

  it('a long write, the wait goes on: no window over the question, and the close is done', async () => {
    const room = await enter();
    const { world, tap, user, seen } = room;

    await takeOut(world, SCHEMA_X);
    const gate = hold(tap, 'writeText', 'project.json');
    const x = move();
    const { done, stopped } = room.close();

    await user.click(await screen.findByTestId('close-guard-wait', {}, { timeout: 9000 }));
    await settle();
    expect(seen.windows).toEqual([]);
    await gate.release();
    await done;
    expect(stopped()).toBe(false);
    await settle();
    expect(seen.windows).toEqual([]);
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
  });

  it('the window could not be closed: the message comes', async () => {
    const room = await enter();
    const { world, user, seen } = room;

    await takeOut(world, SCHEMA_X);
    const x = move();
    const { done, stopped } = room.close();

    await done;
    expect(stopped()).toBe(false);
    await settle();
    expect(seen.windows).toEqual([]);
    room.closeFailed();
    await comes();
    expect(await xOfFirstNode(world, SCHEMA_X.file)).toBe(x);
    await keep(user);
    await settle();
    expect(seen.windows).toHaveLength(1);
  });

  it('the way to the projects was cancelled: the window comes after the save', async () => {
    const { world, user, seen } = await enter({ autosave: false });

    await takeOut(world, SCHEMA_X);
    move();
    await user.click(screen.getByTestId('btn-back'));
    await user.click(await screen.findByTestId('leave-cancel'));
    await settle();
    expect(seen.windows).toEqual([]);
    await save(user);
    await comes();
    await keep(user);
    expect(bars()).toEqual([]);
  });
});

/** The intervals that the windows of «saved separately» hold; `restore` gives the real timers back. */
function trackApartTimers() {
  const live = new Set<unknown>();
  const { setInterval: set, clearInterval: clear } = globalThis;

  globalThis.setInterval = ((run: () => void, ms: number) => {
    const id = set(run, ms);

    if (new Error().stack!.includes('saved-apart')) {
      live.add(id);
    }

    return id;
  }) as never;

  globalThis.clearInterval = ((id: never) => {
    live.delete(id);
    clear(id);
  }) as never;

  const restore = () => {
    globalThis.setInterval = set;
    globalThis.clearInterval = clear;
  };

  return { live, restore };
}

it('after the way out neither a timer nor a listener of the window is left', async () => {
  const { live, restore } = trackApartTimers();

  try {
    const { world, user } = await enter();

    await settle();
    expect(live.size).toBe(0);
    await takeOut(world, SCHEMA_X);
    move();
    await select(user, 'Оплата');
    down();
    await settle();
    // The control: a waiting window looks around
    expect(live.size).toBe(1);
    up();
    await comes();
    expect(live.size).toBe(0);
    await keep(user);
    await settle();
    expect(live.size).toBe(0);
    const taken = await takeOut(world, SCHEMA_Y);

    move();
    down();
    await waitFor(() => expect(live.size).toBe(1));
    fireEvent.click(screen.getByTestId('btn-back'));
    await screen.findByTestId('project-row');
    expect(live.size).toBe(0);
    up();
    expect(taken.entries).toHaveLength(1);
    expect(within(document.body).queryByRole('button', { name: DELETE.ru })).toBeNull();
  } finally {
    restore();
  }
});
