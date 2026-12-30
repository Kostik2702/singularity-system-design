// @vitest-environment jsdom
// SSD-924 (tester): random actions of the list, the palette and the header at random speeds of the disk. The rules are
// of the ticket, not of the code: what is begun is not lost in silence (FR-1), a window of the export is of the schema
// that is open (FR-2), a type lands on the sheet that was open at the press (FR-9), the chosen schema opens (FR-10).
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { at, createDice, press, screenWorld } from './support';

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

/** RUNS=500 for a long one (three seeds, about a minute). */
const RUNS = Number(process.env.RUNS ?? 40);
const TYPES = ['queue', 'service', 'cache', 'database'];

async function run(seed: number) {
  const dice = createDice(seed);
  const top = dice.pick([0, 30, 300]);
  const world = await screenWorld(() => (top === 0 ? 0 : dice.upTo(top)));
  const said: string[] = [`seed ${seed}`, `disk ${top}`];
  const tell = () => said.join(' | ');
  /** What the user has begun and not ended. */
  let field: { element: HTMLInputElement; text: string } | null = null;
  let asked: string | null = null;
  let typed = 0;
  const written: string[] = [];
  /** The presses on the palette: the type, the sheet it was pressed over, whether nothing ran then. */
  let calmPresses: { type: string; id: string }[] = [];
  const before = await world.types();
  let windowOf: string | null = null;
  let idle = true;
  let exportWished = false;
  const stat = { begunOver: 0, exportOver: 0, types: 0 };

  const drain = async () => {
    for (let i = 0; i < 12; i += 1) {
      await world.pass(400);
      await new Promise((done) => real(done));
    }

    idle = true;
  };

  const look = () => {
    if (field !== null) {
      expect(at.field(), `the field is the same: ${tell()}`).toBe(field.element);
      expect(field.element.value, tell()).toBe(field.text);
      expect(document.activeElement, `the focus is in the field: ${tell()}`).toBe(field.element);
    }

    if (asked !== null) {
      expect(at.dialog()?.textContent, `the question stands: ${tell()}`).toContain('Delete');
    }

    const shown = at.dialog()?.querySelector('[data-testid=export-dialog]') ? at.sheet() : null;

    if (shown !== null && windowOf !== null) {
      expect(shown, `the schema under the window is the same: ${tell()}`).toBe(windowOf);
    }

    windowOf = shown;
  };

  const steps = 5 + dice.upTo(5);

  for (let i = 0; i < steps; i += 1) {
    const ids = at.rows().map((element) => element.dataset.schemaId!);
    const act = dice.pick([
      'select',
      'select',
      'select',
      'delete',
      'pencil',
      'trash',
      'plus',
      'export',
      'type',
      'type',
      'wait',
      'drain',
      'letter',
      'enter',
    ]);
    const modal = at.dialog() !== null;

    if (act === 'wait') {
      await world.pass(dice.upTo(250));
    } else if (act === 'drain') {
      await drain();
    } else if (modal || field !== null) {
      if (field !== null && act === 'letter') {
        await world.user.keyboard('z');
        field.text += 'z';
      } else if (field !== null && act === 'enter') {
        said.push('Enter');
        const text = field.text;
        const was = idle;

        await world.user.keyboard('{Enter}');
        idle = false;
        await drain();

        if (was) {
          expect(await world.names(), `Enter with nothing running writes: ${tell()}`).toContain(
            text,
          );
          written.push(text);
          field = null;
        } else if (at.field() === null) {
          expect(await world.names(), `the field has gone, so it is written: ${tell()}`).toContain(
            text,
          );
          written.push(text);
          field = null;
        } else {
          expect(at.field()!.value, tell()).toBe(text);
        }
        // a refused Enter leaves the focus in the field again
      } else if (asked !== null && act === 'delete') {
        said.push('Cancel');
        const cancel = [...at.dialog()!.querySelectorAll('button')].find(
          (button) => button.textContent === 'Cancel',
        )!;

        await world.user.click(cancel);
        asked = null;
      }

      continue;
    } else if (act === 'select') {
      const id = dice.pick(ids);

      said.push(`select ${id.slice(-3)}`);
      const alone = idle;

      await world.user.click(at.rowButton(id)!);

      if (id !== at.open()) {
        idle = false;
      }

      if (alone) {
        // FR-10: whatever is begun over it, the chosen one opens
        const over = dice.pick(['pencil', 'plus', 'trash', 'export', 'nothing', 'type']);
        const switching = at.open() !== id;
        const others = ids.filter((other) => other !== id);

        said.push(`over it ${over}${switching ? '' : ' (late)'}`);

        if (over === 'pencil' || over === 'plus') {
          await world.user.click(over === 'plus' ? at.plus() : at.tool(dice.pick(others), 1)!);
          typed += 1;
          const element = at.field()!;

          await world.user.clear(element);
          await world.user.keyboard(`n${typed}`);
          field = { element, text: `n${typed}` };

          if (switching) {
            stat.begunOver += 1;
          }
        }

        if (over === 'trash') {
          asked = dice.pick(others);
          await world.user.click(at.tool(asked, 2)!);

          if (switching) {
            stat.begunOver += 1;
          }
        }

        if (over === 'export') {
          // in one go: a click of user-event waits between its parts, and the header may be another one by then
          press(at.header('btn-export')!);
          exportWished = true;

          if (switching) {
            stat.exportOver += 1;
          }
        }

        const type = dice.pick(TYPES);

        if (over === 'type') {
          if (switching) {
            said.push('type over the change');
          } else {
            calmPresses.push({ type, id });
          }

          await world.user.click(at.type(type)!);
          stat.types += 1;
        }

        look();

        for (let index = 0; index < 6; index += 1) {
          await world.pass(60);
          look();
        }

        await drain();
        look();
        // a row under a pencil has no active mark: the sheet tells it
        const names = await world.names();
        const list = Object.keys(await world.types());

        expect(at.sheet(), `the chosen one is open: ${tell()}`).toContain(names[list.indexOf(id)]!);

        if (exportWished) {
          expect(at.dialog(), `the window of the export: ${tell()}`).not.toBeNull();
          exportWished = false;
          await world.user.keyboard('{Escape}');
          await world.pass(50);
          windowOf = null;
        }
      }
    } else if (act === 'pencil' || act === 'plus') {
      const id = dice.pick(ids);

      said.push(`${act} ${id.slice(-3)}`);
      await world.user.click(act === 'plus' ? at.plus() : at.tool(id, 1)!);
      // "+" during a creation opens its field later
      const element = at.field();

      if (element === null) {
        await drain();
        await world.user.keyboard('{Escape}');
        continue;
      }

      if (act === 'plus' && element.disabled) {
        continue;
      }

      typed += 1;
      await world.user.clear(element);
      await world.user.keyboard(`n${typed}`);

      if (at.field() !== element || element.value !== `n${typed}`) {
        // the field of a creation that is being written, not one begun here
        await drain();

        if (at.field()) {
          await world.user.keyboard('{Escape}');
        }

        continue;
      }

      field = { element, text: `n${typed}` };
    } else if (act === 'trash') {
      asked = dice.pick(ids);
      said.push(`trash ${asked.slice(-3)}`);
      await world.user.click(at.tool(asked, 2)!);
    } else if (act === 'delete' && ids.length > 1) {
      const id = dice.pick(ids);

      said.push(`delete ${id.slice(-3)}${id === at.open() ? ' (open)' : ''}`);
      const alone = idle;

      await world.user.click(at.tool(id, 2)!);
      const yes = [...at.dialog()!.querySelectorAll('button')].find(
        (button) => button.textContent === 'Delete',
      )!;

      await world.user.click(yes);
      idle = false;
      calmPresses = calmPresses.filter((calmPress) => calmPress.id !== id);

      if (alone) {
        // begun at once, over the deletion
        await world.pass(1);

        if (at.dialog() === null) {
          await world.user.click(at.plus());
          typed += 1;
          const element = at.field()!;

          await world.user.clear(element);
          await world.user.keyboard(`n${typed}`);
          field = { element, text: `n${typed}` };
          stat.begunOver += 1;
          look();
          await drain();
          look();
          expect(Object.keys(await world.types()), `it is deleted: ${tell()}`).not.toContain(id);
        }
      }
    } else if (act === 'type' && idle && at.type('queue') !== null) {
      const type = dice.pick(TYPES);
      const id = at.open()!;

      said.push(`type ${type} on ${id.slice(-3)}`);
      const count = at.count();

      await world.user.click(at.type(type)!);
      expect(at.count(), `on the open sheet at once: ${tell()}`).toBe(count + 1);
      calmPresses.push({ type, id });
      stat.types += 1;
    } else if (act === 'export' && idle && at.header('btn-export') !== null) {
      said.push('export');
      await world.user.click(at.header('btn-export')!);
      await drain();
      expect(at.dialog(), tell()).not.toBeNull();
      await world.user.keyboard('{Escape}');
      await world.pass(50);
      windowOf = null;
    }

    look();
  }

  await drain();
  await drain();
  look();

  if (field !== null) {
    const { text } = field;

    await world.user.keyboard('{Enter}');
    await drain();
    expect(
      (await world.names()).filter((name) => name === text),
      `the next Enter writes it once: ${tell()}`,
    ).toHaveLength(1);
  }

  // every type is on the sheet it was pressed over, and nowhere else
  const after = await world.types();

  for (const id of Object.keys(after)) {
    expect(after[id]!.slice().sort(), `the types of ${id}: ${tell()}`).toEqual(
      [
        ...(before[id] ?? []),
        ...calmPresses
          .filter((calmPress) => calmPress.id === id)
          .map((calmPress) => calmPress.type),
      ].sort(),
    );
  }

  expect(world.onBack).not.toHaveBeenCalled();
  expect(at.alert(), tell()).toBe('');
  world.close();

  return stat;
}

describe('random actions (SSD-924, S-1, S-3, S-5, S-11, S-14)', () => {
  it.each([924, 945, 27])('seed %i', { timeout: 900_000 }, async (first) => {
    const sum = { begunOver: 0, exportOver: 0, types: 0 };
    const bad: string[] = [];

    for (let i = 0; i < RUNS; i += 1) {
      try {
        const stat = await run(first * 100_000 + i);

        for (const key of Object.keys(sum) as (keyof typeof sum)[]) {
          sum[key] += stat[key];
        }
      } catch (error) {
        bad.push(String((error as Error).message).slice(0, 700));
        cleanup();
      }
    }

    expect(bad).toEqual([]);
    // the runs did meet what they are about
    expect(sum.begunOver).toBeGreaterThan(RUNS / 8);
    expect(sum.exportOver).toBeGreaterThan(0);
    expect(sum.types).toBeGreaterThan(0);
  });
});
