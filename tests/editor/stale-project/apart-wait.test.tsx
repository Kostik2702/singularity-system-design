// SSD-835 (tester), FR-16 and NFR-3 in jsdom: every hindrance alone and in pairs, the end that got lost, the read of
// the disk under the window. The real presses are in tests/e2e/save/saved-apart.spec.ts.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_X,
  CONTRACTS_PATH_X,
  alerts,
  apart,
  comes,
  down,
  enter,
  hold,
  is,
  item,
  keep,
  listed,
  move,
  nameField,
  opener,
  pause,
  placed,
  said,
  settle,
  shut,
  takeOut,
  up,
} from './apart-room';
import type { Room } from './apart-room';

afterEach(shut);

/** The code of the window «Экспорт» comes when `come` says so; without that, at once. */
const code = vi.hoisted(() => ({ come: Promise.resolve() }));

vi.mock('@/features/export', async (importOriginal) => {
  await code.come;

  return importOriginal();
});

/** What a native drag carries: jsdom has none of its own. */
const CARRIED = { dataTransfer: { setData: () => undefined, effectAllowed: '' } };

type Hindrance = { start(room: Room): Promise<unknown>; end(room: Room): Promise<unknown> };

function escape({ user }: Room) {
  return user.keyboard('{Escape}');
}

/** Clicks without a pointer, so that one hindrance does not end another. */
function click(element: HTMLElement) {
  return fireEvent.click(element);
}

const HINDRANCES: Record<string, Hindrance> = {
  'a pressed button': { start: async () => down(), end: async () => up() },
  'a type dragged from the palette': {
    start: async () => fireEvent.dragStart(screen.getAllByTestId('palette-item')[0]!, CARRIED),
    end: async () => fireEvent.dragEnd(screen.getAllByTestId('palette-item')[0]!),
  },
  'the name field of a schema': {
    start: async () =>
      click(within(item('Доставка')).getByRole('button', { name: 'Переименовать' })),
    end: escape,
  },
  'the question about Z': {
    start: async () => {
      click(within(item('Доставка')).getByRole('button', { name: 'Удалить схему' }));
      await screen.findByRole('dialog');
    },
    end: async () => click(await screen.findByRole('button', { name: 'Отмена' })),
  },
  'the settings': {
    start: async () => {
      click(screen.getByTestId('btn-settings'));
      // the window itself: the layer shown while its code comes is a dialog too
      await screen.findByTestId('settings-done');
    },
    end: async () => click(await screen.findByTestId('settings-done')),
  },
  'the export': {
    start: async () => {
      click(screen.getByTestId('btn-export'));
      // the window itself: the layer shown while its code comes is a dialog too
      await screen.findByTestId('export-run');
    },
    end: escape,
  },
};

async function back(room: Room) {
  await takeOut(room.world, SCHEMA_X);
  const x = move();

  return async () => {
    await placed(room.world, SCHEMA_X.file, x);
    await is('saved');
  };
}

// Stands before every other opening of «Экспорт»: the code of a window is read once in a file.
it('the layer shown while the code of a window comes is waited for as well', async () => {
  const room = await enter();
  const written = await back(room);
  let come = () => {};

  code.come = new Promise<void>((done) => {
    come = done;
  });
  click(screen.getByTestId('btn-export'));
  await screen.findByTestId('window-pending');
  await written();
  await settle();
  expect(screen.queryByTestId('window-pending')).not.toBeNull();
  expect(screen.queryByTestId('export-run')).toBeNull();
  expect(room.seen.windows).toEqual([]);
  await act(async () => come());
  // the opening was not cancelled: the window itself came
  await screen.findByTestId('export-run');
  await settle();
  expect(room.seen.windows).toEqual([]);
  await escape(room);
  await comes();
});

describe('each hindrance alone', () => {
  it.each(Object.keys(HINDRANCES))('%s', async (name) => {
    const room = await enter();
    const written = await back(room);

    await HINDRANCES[name]!.start(room);
    await written();
    await settle();
    expect(room.seen.windows).toEqual([]);
    await HINDRANCES[name]!.end(room);
    await comes();
    await keep(room.user);
    await settle();
    expect(room.seen.windows).toHaveLength(1);
    expect(alerts()).toEqual([]);
  });
});

describe('in pairs: the end of one of them is not enough', () => {
  it.each([
    ['the name field of a schema', 'a pressed button'],
    ['a pressed button', 'the settings'],
    ['the settings', 'a pressed button'],
    ['a type dragged from the palette', 'the name field of a schema'],
    ['the export', 'a type dragged from the palette'],
    ['a pressed button', 'the question about Z'],
    ['a type dragged from the palette', 'a pressed button'],
  ])('%s ends first, then %s', async (first, second) => {
    const room = await enter();
    const written = await back(room);

    await HINDRANCES[first]!.start(room);
    await HINDRANCES[second]!.start(room);
    await written();
    await HINDRANCES[first]!.end(room);
    await settle();
    expect(room.seen.windows).toEqual([]);
    await HINDRANCES[second]!.end(room);
    await comes();
    await settle();
    expect(room.seen.windows).toHaveLength(1);
  });
});

describe('the end that got lost does not hold the window for ever', () => {
  it('the release never came: the first move without buttons', async () => {
    const room = await enter();
    const written = await back(room);

    down();
    await written();
    await pause(1500);
    expect(room.seen.windows).toEqual([]);
    fireEvent.pointerMove(document.body, { buttons: 1 });
    await settle();
    expect(room.seen.windows).toEqual([]);
    fireEvent.pointerMove(document.body, { buttons: 0 });
    await comes();
  });
  it('the end of the drag never came: the first move without buttons', async () => {
    const room = await enter();
    const written = await back(room);

    fireEvent.dragStart(screen.getAllByTestId('palette-item')[0]!, CARRIED);
    await written();
    await settle();
    expect(room.seen.windows).toEqual([]);
    fireEvent.pointerMove(document.body, { buttons: 0 });
    await comes();
  });
  it('the browser window lost the focus and got it back: the field holds on', async () => {
    const room = await enter();
    const written = await back(room);

    await HINDRANCES['the name field of a schema']!.start(room);
    await written();
    fireEvent.blur(window);
    fireEvent.focus(window);
    await settle();
    expect(room.seen.windows).toEqual([]);
    expect(document.activeElement).toBe(nameField());
    await escape(room);
    await comes();
  });
});

it('typing: a composition and a held key; nothing of the text is lost', async () => {
  const room = await enter();
  const written = await back(room);

  await HINDRANCES['the name field of a schema']!.start(room);
  await room.user.clear(nameField());
  fireEvent.compositionStart(nameField());
  fireEvent.change(nameField(), { target: { value: 'にほ' } });
  await written();
  await settle();
  fireEvent.compositionEnd(nameField());
  expect(nameField().value).toBe('にほ');
  await escape(room);

  // a key held on the page: the repeats go on for a second
  for (let i = 0; i < 20; i += 1) {
    fireEvent.keyDown(document.body, { key: 'Enter', repeat: true });
    await pause(50);
  }

  expect(room.seen.windows).toEqual([]);
  await comes();
});

describe('a switch, a creation and a deletion under way', () => {
  it('the read of Y is held', async () => {
    const room = await enter();

    await takeOut(room.world, SCHEMA_X);
    const gate = hold(room.tap, 'readText', 'y.json');
    const x = move();

    await room.user.click(opener('Оплата'));
    await placed(room.world, SCHEMA_X.file, x);
    await waitFor(() => expect(gate.reached()).toBe(true));
    await settle();
    expect(room.seen.windows).toEqual([]);
    await gate.release();
    await comes();
    expect(said()).toContain('«Заказы»');
  });
  it('the deletion of Z is held', async () => {
    const room = await enter();
    const written = await back(room);

    await HINDRANCES['the question about Z']!.start(room);
    await written();
    const gate = hold(room.tap, 'writeText', 'project.json');

    click(screen.getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(gate.reached()).toBe(true));
    await settle();
    expect(room.seen.windows).toEqual([]);
    await gate.release();
    await comes();
    expect(listed()).not.toContain('Доставка');
  });
});

it('a hindrance that begins while the disk is asked about the contracts is waited for as well', async () => {
  const room = await enter();

  await takeOut(room.world, SCHEMA_X);
  const x = move();

  down();
  await placed(room.world, SCHEMA_X.file, x);
  await is('saved');
  const gate = hold(room.tap, 'exists', CONTRACTS_PATH_X);

  up();
  await waitFor(() => expect(gate.reached()).toBe(true), { timeout: 3000 });
  down();
  await gate.release();
  await settle();
  expect(room.seen.windows).toEqual([]);
  up();
  await comes();
});

it('the focus on a switch, a checkbox or a button does not hold the window', async () => {
  const room = await enter();
  const written = await back(room);

  act(() => screen.getByTestId('autosave-switch').focus());
  await written();
  await comes();
  await keep(room.user);
  expect(document.activeElement).toBe(screen.getByTestId('autosave-switch'));
  expect(apart()).toBeNull();
});
