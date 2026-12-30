// @vitest-environment jsdom
// Random actions at random disk speeds. Required rules: nothing begun is lost in silence, an export window is of the
// open schema, a type lands on the sheet open at the press, the chosen schema opens.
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

interface Field {
  element: HTMLInputElement;
  text: string;
}

interface Press {
  type: string;
  id: string;
}

interface Stat {
  begunOver: number;
  exportOver: number;
  types: number;
}

interface Run {
  dice: ReturnType<typeof createDice>;
  world: Awaited<ReturnType<typeof screenWorld>>;
  said: string[];
  /** What the user has begun and not ended. */
  field: Field | null;
  asked: string | null;
  typed: number;
  /** The presses on the palette: the type, the sheet it was pressed over, whether nothing ran then. */
  calmPresses: Press[];
  windowOf: string | null;
  isIdle: boolean;
  isExportWished: boolean;
  stat: Stat;
}

function tell(state: Run) {
  return state.said.join(' | ');
}

async function startRun(seed: number): Promise<Run> {
  const dice = createDice(seed);
  const top = dice.pick([0, 30, 300]);
  const world = await screenWorld(() => (top === 0 ? 0 : dice.upTo(top)));

  return {
    dice,
    world,
    said: [`seed ${seed}`, `disk ${top}`],
    field: null,
    asked: null,
    typed: 0,
    calmPresses: [],
    windowOf: null,
    isIdle: true,
    isExportWished: false,
    stat: { begunOver: 0, exportOver: 0, types: 0 },
  };
}

async function drain(state: Run) {
  for (let i = 0; i < 12; i += 1) {
    await state.world.pass(400);
    await new Promise((done) => real(done));
  }

  state.isIdle = true;
}

/** What the user has begun is still there, and the window is over the same schema. */
function expectNothingLost(state: Run) {
  const { field, asked } = state;

  if (field !== null) {
    expect(at.field(), `the field is the same: ${tell(state)}`).toBe(field.element);
    expect(field.element.value, tell(state)).toBe(field.text);
    expect(document.activeElement, `the focus is in the field: ${tell(state)}`).toBe(field.element);
  }

  if (asked !== null) {
    expect(at.dialog()?.textContent, `the question stands: ${tell(state)}`).toContain('Delete');
  }

  const shown = at.dialog()?.querySelector('[data-testid=export-dialog]') ? at.sheet() : null;

  if (shown !== null && state.windowOf !== null) {
    expect(shown, `the schema under the window is the same: ${tell(state)}`).toBe(state.windowOf);
  }

  state.windowOf = shown;
}

function dialogButton(label: string) {
  return [...at.dialog()!.querySelectorAll('button')].find(
    (button) => button.textContent === label,
  )!;
}

/** A name typed into the field that is open now, and remembered as begun. */
async function typeName(state: Run, element: HTMLInputElement) {
  state.typed += 1;
  await state.world.user.clear(element);
  await state.world.user.keyboard(`n${state.typed}`);
  state.field = { element, text: `n${state.typed}` };
}

async function pressEnter(state: Run, field: Field) {
  state.said.push('Enter');
  const { text } = field;
  const isIdleBefore = state.isIdle;

  await state.world.user.keyboard('{Enter}');
  state.isIdle = false;
  await drain(state);

  if (isIdleBefore) {
    expect(
      await state.world.names(),
      `Enter with nothing running writes: ${tell(state)}`,
    ).toContain(text);
    state.field = null;
  } else if (at.field() === null) {
    expect(
      await state.world.names(),
      `the field has gone, so it is written: ${tell(state)}`,
    ).toContain(text);
    state.field = null;
  } else {
    expect(at.field()!.value, tell(state)).toBe(text);
  }
  // A refused Enter leaves the focus in the field again
}

/** While a question or a field is open, only they are answered. */
async function answerOpen(state: Run, act: string) {
  const { field } = state;

  if (field !== null && act === 'letter') {
    await state.world.user.keyboard('z');
    field.text += 'z';
  } else if (field !== null && act === 'enter') {
    await pressEnter(state, field);
  } else if (state.asked !== null && act === 'delete') {
    state.said.push('Cancel');
    await state.world.user.click(dialogButton('Cancel'));
    state.asked = null;
  }
}

interface Choice {
  id: string;
  ids: string[];
  isSwitching: boolean;
  over: string;
}

function countBegunOver(state: Run, { isSwitching }: Choice) {
  if (isSwitching) {
    state.stat.begunOver += 1;
  }
}

async function beginOver(state: Run, choice: Choice) {
  const { ids, id, over, isSwitching } = choice;
  const { dice, world } = state;
  const others = ids.filter((other) => other !== id);

  if (over === 'pencil' || over === 'plus') {
    await world.user.click(over === 'plus' ? at.plus() : at.tool(dice.pick(others), 1)!);
    await typeName(state, at.field()!);
    countBegunOver(state, choice);
  }

  if (over === 'trash') {
    state.asked = dice.pick(others);
    await world.user.click(at.tool(state.asked, 2)!);
    countBegunOver(state, choice);
  }

  if (over === 'export') {
    // In one go: a click of user-event waits between its parts, and the header may be another one by then
    press(at.header('btn-export')!);
    state.isExportWished = true;

    if (isSwitching) {
      state.stat.exportOver += 1;
    }
  }
}

async function pressTypeOver(state: Run, { over, isSwitching, id }: Choice) {
  const type = state.dice.pick(TYPES);

  if (over !== 'type') {
    return;
  }

  if (isSwitching) {
    state.said.push('type over the change');
  } else {
    state.calmPresses.push({ type, id });
  }

  await state.world.user.click(at.type(type)!);
  state.stat.types += 1;
}

async function expectChosenOpens(state: Run, id: string) {
  const { world } = state;
  // A row under a pencil has no active mark: the sheet tells it
  const names = await world.names();
  const list = Object.keys(await world.types());

  expect(at.sheet(), `the chosen one is open: ${tell(state)}`).toContain(names[list.indexOf(id)]!);

  if (state.isExportWished) {
    expect(at.dialog(), `the window of the export: ${tell(state)}`).not.toBeNull();
    state.isExportWished = false;
    await world.user.keyboard('{Escape}');
    await world.pass(50);
    state.windowOf = null;
  }
}

/** Whatever is begun over it, the chosen one opens */
async function goOverTheChoice(state: Run, id: string, ids: string[]) {
  const over = state.dice.pick(['pencil', 'plus', 'trash', 'export', 'nothing', 'type']);
  const choice = { id, ids, over, isSwitching: at.open() !== id };

  state.said.push(`over it ${over}${choice.isSwitching ? '' : ' (late)'}`);
  await beginOver(state, choice);
  await pressTypeOver(state, choice);
  expectNothingLost(state);

  for (let index = 0; index < 6; index += 1) {
    await state.world.pass(60);
    expectNothingLost(state);
  }

  await drain(state);
  expectNothingLost(state);
  await expectChosenOpens(state, id);
}

async function selectRow(state: Run, ids: string[]) {
  const id = state.dice.pick(ids);

  state.said.push(`select ${id.slice(-3)}`);
  const isAlone = state.isIdle;

  await state.world.user.click(at.rowButton(id)!);

  if (id !== at.open()) {
    state.isIdle = false;
  }

  if (isAlone) {
    await goOverTheChoice(state, id, ids);
  }
}

/** Returns whether the screen is looked at after the action. */
async function beginName(state: Run, act: string, ids: string[]) {
  const { world } = state;
  const id = state.dice.pick(ids);

  state.said.push(`${act} ${id.slice(-3)}`);
  await world.user.click(act === 'plus' ? at.plus() : at.tool(id, 1)!);
  // "+" during a creation opens its field later
  const element = at.field();

  if (element === null) {
    await drain(state);
    await world.user.keyboard('{Escape}');

    return false;
  }

  if (act === 'plus' && element.disabled) {
    return false;
  }

  state.typed += 1;
  await world.user.clear(element);
  await world.user.keyboard(`n${state.typed}`);

  if (at.field() !== element || element.value !== `n${state.typed}`) {
    // The field of a creation that is being written, not one begun here
    await drain(state);

    if (at.field()) {
      await world.user.keyboard('{Escape}');
    }

    return false;
  }

  state.field = { element, text: `n${state.typed}` };

  return true;
}

async function deleteRow(state: Run, ids: string[]) {
  const { world } = state;
  const id = state.dice.pick(ids);

  state.said.push(`delete ${id.slice(-3)}${id === at.open() ? ' (open)' : ''}`);
  const isAlone = state.isIdle;

  await world.user.click(at.tool(id, 2)!);
  await world.user.click(dialogButton('Delete'));
  state.isIdle = false;
  state.calmPresses = state.calmPresses.filter((calmPress) => calmPress.id !== id);

  if (!isAlone) {
    return;
  }

  // Begun at once, over the deletion
  await world.pass(1);

  if (at.dialog() === null) {
    await world.user.click(at.plus());
    await typeName(state, at.field()!);
    state.stat.begunOver += 1;
    expectNothingLost(state);
    await drain(state);
    expectNothingLost(state);
    expect(Object.keys(await world.types()), `it is deleted: ${tell(state)}`).not.toContain(id);
  }
}

async function pressType(state: Run) {
  const type = state.dice.pick(TYPES);
  const id = at.open()!;

  state.said.push(`type ${type} on ${id.slice(-3)}`);
  const count = at.count();

  await state.world.user.click(at.type(type)!);
  expect(at.count(), `on the open sheet at once: ${tell(state)}`).toBe(count + 1);
  state.calmPresses.push({ type, id });
  state.stat.types += 1;
}

async function openExport(state: Run) {
  state.said.push('export');
  await state.world.user.click(at.header('btn-export')!);
  await drain(state);
  expect(at.dialog(), tell(state)).not.toBeNull();
  await state.world.user.keyboard('{Escape}');
  await state.world.pass(50);
  state.windowOf = null;
}

async function pressTrash(state: Run, ids: string[]) {
  state.asked = state.dice.pick(ids);
  state.said.push(`trash ${state.asked.slice(-3)}`);
  await state.world.user.click(at.tool(state.asked, 2)!);
}

async function actOnRow(state: Run, act: string, ids: string[]) {
  if (act === 'select') {
    await selectRow(state, ids);
  } else if (act === 'trash') {
    await pressTrash(state, ids);
  } else if (act === 'delete' && ids.length > 1) {
    await deleteRow(state, ids);
  }
}

/** An action on a calm screen. Returns whether the screen is looked at after it. */
async function actOnScreen(state: Run, act: string, ids: string[]) {
  if (act === 'pencil' || act === 'plus') {
    return beginName(state, act, ids);
  }

  if (act === 'type' && state.isIdle && at.type('queue') !== null) {
    await pressType(state);
  } else if (act === 'export' && state.isIdle && at.header('btn-export') !== null) {
    await openExport(state);
  } else {
    await actOnRow(state, act, ids);
  }

  return true;
}

const ACTS = [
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
];

async function takeStep(state: Run) {
  const ids = at.rows().map((element) => element.dataset.schemaId!);
  const act = state.dice.pick(ACTS);
  const isModal = at.dialog() !== null;

  if (act === 'wait') {
    await state.world.pass(state.dice.upTo(250));
  } else if (act === 'drain') {
    await drain(state);
  } else if (isModal || state.field !== null) {
    await answerOpen(state, act);

    return;
  } else {
    const isLooked = await actOnScreen(state, act, ids);

    if (!isLooked) {
      return;
    }
  }

  expectNothingLost(state);
}

async function expectNextEnterWritesOnce(state: Run, field: Field) {
  const { text } = field;

  await state.world.user.keyboard('{Enter}');
  await drain(state);
  expect(
    (await state.world.names()).filter((name) => name === text),
    `the next Enter writes it once: ${tell(state)}`,
  ).toHaveLength(1);
}

async function expectTypesWherePressed(state: Run, before: Record<string, string[]>) {
  const after = await state.world.types();

  for (const id of Object.keys(after)) {
    const pressed = state.calmPresses
      .filter((calmPress) => calmPress.id === id)
      .map((calmPress) => calmPress.type);

    expect(after[id]!.slice().sort(), `the types of ${id}: ${tell(state)}`).toEqual(
      [...(before[id] ?? []), ...pressed].sort(),
    );
  }
}

async function run(seed: number) {
  const state = await startRun(seed);
  const before = await state.world.types();
  const steps = 5 + state.dice.upTo(5);

  for (let i = 0; i < steps; i += 1) {
    await takeStep(state);
  }

  await drain(state);
  await drain(state);
  expectNothingLost(state);

  if (state.field !== null) {
    await expectNextEnterWritesOnce(state, state.field);
  }

  await expectTypesWherePressed(state, before);
  expect(state.world.onBack).not.toHaveBeenCalled();
  expect(at.alert(), tell(state)).toBe('');
  state.world.close();

  return state.stat;
}

function addStat(sum: Stat, stat: Stat) {
  for (const key of Object.keys(sum) as (keyof Stat)[]) {
    sum[key] += stat[key];
  }
}

describe('random actions (SSD-924, S-1, S-3, S-5, S-11, S-14)', () => {
  it.each([924, 945, 27])('seed %i', { timeout: 900_000 }, async (first) => {
    const sum = { begunOver: 0, exportOver: 0, types: 0 };
    const bad: string[] = [];

    for (let i = 0; i < RUNS; i += 1) {
      try {
        const stat = await run(first * 100_000 + i);

        addStat(sum, stat);
      } catch (error) {
        bad.push(String((error as Error).message).slice(0, 700));
        cleanup();
      }
    }

    expect(bad).toEqual([]);
    // The runs did meet what they are about
    expect(sum.begunOver).toBeGreaterThan(RUNS / 8);
    expect(sum.exportOver).toBeGreaterThan(0);
    expect(sum.types).toBeGreaterThan(0);
  });
});
