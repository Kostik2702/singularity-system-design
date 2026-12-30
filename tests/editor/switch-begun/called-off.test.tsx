// @vitest-environment jsdom
// The window "Export" opened over X after the choice of Y was called off stands through whatever the queue still does,
// and what is chosen in it is kept. Session: called-off.test.ts here.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { at, screenWorld } from './support';

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" /> };
});

const real = globalThis.setImmediate;

beforeAll(async () => {
  await initI18n('en');
  await import('@/features/export');
});

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function get(id: string) {
  return document.querySelector<HTMLElement>(`[data-testid=${id}]`);
}

function button(name: string, within: ParentNode) {
  return [...within.querySelectorAll<HTMLElement>('button')].find(
    (element) => element.textContent === name,
  )!;
}

/** What is chosen in the window: the scope and the format, as the screen readers are told. */
function chosen() {
  return [...get('export-dialog')!.querySelectorAll('[role=radio]')].map(
    (element) => `${element.textContent} ${element.getAttribute('aria-checked')}`,
  );
}

type World = Awaited<ReturnType<typeof screenWorld>>;

async function fourRows() {
  // the list is written in a second, a schema in three
  const world: World = await screenWorld(() => delayOf(world.log.at(-1)!), ['X', 'Y', 'W', 'V']);

  return world;
}

function delayOf(call: string) {
  if (/project\.json/.test(call)) {
    return 1000;
  }

  return /writeText/.test(call) ? 3000 : 10;
}

async function remove(world: World, id: string) {
  await world.user.click(at.tool(id, 2)!);
  await world.user.click(button('Delete', at.dialog()!));
  await world.pass(5);
}

async function chooseOver(world: World, { idY, last }: { idY: string; last: string }) {
  world.failNext(/writeText .*project\.json/);
  await remove(world, last);
  await world.user.click(at.rowButton(idY)!);
}

async function renameRow(world: World, id: string) {
  await world.user.click(at.tool(id, 1)!);
  await world.user.clear(at.field()!);
  await world.user.keyboard('W2{Enter}');
}

async function expectRefusalTold(world: World) {
  for (let i = 0; i < 30 && at.alert() === ''; i += 1) {
    await world.pass(100);
  }

  expect(world.failed(), 'the deletion of V is refused').toBe(true);
  const told = at.alert();

  expect(told).not.toBe('');
  expect(at.dialog()).toBeNull();
  const names = await world.names();

  expect(names.join()).toBe('X,Y,W,V');

  return { told, names };
}

async function expectExportAtOnce(world: World, names: string[]) {
  await world.user.click(at.header('btn-export')!);

  for (let i = 0; i < 20 && get('export-dialog') === null; i += 1) {
    await world.pass(1);
    await new Promise((done) => real(done));
  }

  const dialog = get('export-dialog');

  expect(dialog, 'at once').not.toBeNull();
  expect(await world.names(), 'the queue has not ended').toEqual(names);

  return dialog;
}

async function expectChoiceInWindow(world: World) {
  await world.user.click(button('Current diagram', get('export-scope')!));
  await world.user.click(get('export-format-markdown')!);
  const was = chosen();

  expect(was.some((entry) => entry === 'Current diagram true')).toBe(true);

  return was;
}

/** Every moment until the end and after it. */
async function expectSameWindow(world: World, dialog: HTMLElement | null) {
  for (let i = 0; i < 80; i += 1) {
    await world.pass(100);
    expect(get('export-dialog'), 'the same window').toBe(dialog);
  }
}

describe('S-4: the window over X, the queue goes on', () => {
  it.each([
    ['the name of W', 'X,Y,W2,V'],
    ['the name of W, and it is refused', 'X,Y,W,V'],
    ['the deletion of W', 'X,Y,V'],
  ])('%s', async (step, left) => {
    const isDeletion = step.startsWith('the deletion');
    const isRefused = step.endsWith('refused');
    const world = await fourRows();
    const [idX, idY, third, last] = at.rows().map((element) => element.dataset.schemaId!);

    expect(at.open()).toBe(idX);
    await chooseOver(world, { idY: idY!, last: last! });

    if (isDeletion) {
      await remove(world, third!);
    } else {
      await renameRow(world, third!);
    }

    expect(at.alert()).toBe('');

    const { told, names } = await expectRefusalTold(world);

    if (isRefused) {
      world.failNext(/writeText .*schemas/);
    }

    const dialog = await expectExportAtOnce(world, names);

    const was = await expectChoiceInWindow(world);

    await expectSameWindow(world, dialog);

    expect((await world.names()).join()).toBe(left);
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
    expect(chosen()).toEqual(was);
    expect(at.open() ?? idX, 'X is open').toBe(idX);

    if (isRefused) {
      expect(at.alert()).not.toBe(told);
    } else {
      expect(at.alert()).toBe(told);
    }
  });
});
