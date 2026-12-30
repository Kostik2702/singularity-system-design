// @vitest-environment jsdom
// SSD-959 (tester), S-4 on the screen: the window "Export" opened over X after the choice of Y was called off stands
// through whatever the queue still does, and what is chosen in it is kept. Session: called-off.test.ts here.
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

describe('S-4: the window over X, the queue goes on', () => {
  it.each([
    ['the name of W', 'X,Y,W2,V'],
    ['the name of W, and it is refused', 'X,Y,W,V'],
    ['the deletion of W', 'X,Y,V'],
  ])('%s', async (step, left) => {
    const deletes = step.startsWith('the deletion');
    const refused = step.endsWith('refused');
    const world: Awaited<ReturnType<typeof screenWorld>> = await screenWorld(
      // the list is written in a second, a schema in three
      () => {
        if (/project\.json/.test(world.log.at(-1)!)) {
          return 1000;
        }

        if (/writeText/.test(world.log.at(-1)!)) {
          return 3000;
        }

        return 10;
      },
      ['X', 'Y', 'W', 'V'],
    );
    const [idX, idY, third, last] = at.rows().map((element) => element.dataset.schemaId!);

    expect(at.open()).toBe(idX);
    const remove = async (id: string) => {
      await world.user.click(at.tool(id, 2)!);
      await world.user.click(button('Delete', at.dialog()!));
      await world.pass(5);
    };

    world.failNext(/writeText .*project\.json/);
    await remove(last!);
    await world.user.click(at.rowButton(idY!)!);

    if (deletes) {
      await remove(third!);
    } else {
      await world.user.click(at.tool(third!, 1)!);
      await world.user.clear(at.field()!);
      await world.user.keyboard('W2{Enter}');
    }

    expect(at.alert()).toBe('');

    for (let i = 0; i < 30 && at.alert() === ''; i += 1) {
      await world.pass(100);
    }

    expect(world.failed(), 'the deletion of V is refused').toBe(true);
    const told = at.alert();

    expect(told).not.toBe('');
    expect(at.dialog()).toBeNull();
    const names = await world.names();

    expect(names.join()).toBe('X,Y,W,V');

    if (refused) {
      world.failNext(/writeText .*schemas/);
    }

    await world.user.click(at.header('btn-export')!);

    for (let i = 0; i < 20 && get('export-dialog') === null; i += 1) {
      await world.pass(1);
      await new Promise((done) => real(done));
    }

    const dialog = get('export-dialog');

    expect(dialog, 'at once').not.toBeNull();
    expect(await world.names(), 'the queue has not ended').toEqual(names);
    await world.user.click(button('Current diagram', get('export-scope')!));
    await world.user.click(get('export-format-markdown')!);
    const was = chosen();

    expect(was.some((entry) => entry === 'Current diagram true')).toBe(true);

    // every moment until the end and after it
    for (let i = 0; i < 80; i += 1) {
      await world.pass(100);
      expect(get('export-dialog'), 'the same window').toBe(dialog);
    }

    expect((await world.names()).join()).toBe(left);
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
    expect(chosen()).toEqual(was);
    expect(at.open() ?? idX, 'X is open').toBe(idX);

    if (refused) {
      expect(at.alert()).not.toBe(told);
    } else {
      expect(at.alert()).toBe(told);
    }
  });
});
