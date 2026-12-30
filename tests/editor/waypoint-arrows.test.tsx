// The real sheet and store in jsdom; time comes from a fake `now` of the store.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { mountSheet, stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createEditorStore } from '@/editor';
import { mergePolicy } from '@/editor/core/commands';
import { initI18n } from '@/i18n';
import type { Point } from '@/common/types/canvas/point';
import { undoInAct, redoInAct } from '@/features/app-context/test-support';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(cleanup);

const POINT_A: Point = { x: 192, y: 72 };
const POINT_B: Point = { x: 216, y: 72 };
const OTHER: Point[] = [{ x: 96, y: 96 }];

function buildSchema(spot: Point = POINT_A): SchemaFile {
  const schema = sampleSchema();

  schema.edges.push({ id: 'e_2', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_odd' } });
  schema.edges[0] = { ...schema.edges[0]!, contractCount: 1 };
  schema.layout.edges = {
    e_1: { waypoints: [{ ...spot }, { ...POINT_B }] },
    e_2: { waypoints: OTHER.map((spot) => ({ ...spot })) },
  };

  return schema;
}

function setup(
  spot: Point = POINT_A,
  before: (store: EditorStore, tick: () => void) => void = () => {},
) {
  let time = 1_000_000;
  const clock = {
    wait: (ms: number) => {
      time += ms;
    },
  };
  const store = createEditorStore(buildSchema(spot), { now: () => time });

  before(store, () => clock.wait(2000));
  mountSheet(store);

  return { store, clock };
}

function run(store: EditorStore, command: EditorCommand) {
  act(() => {
    const result = store.getState().dispatch(command);

    if (!result.ok) {
      throw result.error;
    }
  });
}

function select(store: EditorStore, edge: string | null) {
  act(() => store.getState().select({ nodes: [], edges: edge === null ? [] : [edge] }));
}

function handles() {
  return screen.queryAllByTestId('canvas-waypoint') as unknown as SVGGElement[];
}

function focus(index = 0) {
  act(() => handles()[index]!.focus());
}

/** On what holds the focus now: that is how an arrow reaches the handle for a person */
function press(key: string, extra: { shiftKey?: boolean; repeat?: boolean } = {}) {
  const target = document.activeElement!;

  expect(target.getAttribute('data-testid'), 'focus is on the handle').toBe('canvas-waypoint');
  fireEvent.keyDown(target, { key, ...extra });
}

const ARROW_RIGHT = 'ArrowRight';

function bends(store: EditorStore, edge = 'e_1') {
  return store
    .getState()
    .schema.layout.edges[edge]!.waypoints.map((waypoint) => ({ x: waypoint.x, y: waypoint.y }));
}

function firstBend(store: EditorStore) {
  return bends(store)[0];
}

function nodeName(store: EditorStore) {
  return store.getState().schema.nodes[0]!.name;
}

const RENAME: EditorCommand = { type: 'updateNode', id: 'n_ui', patch: { name: 'Renamed' } };

function withPrior(spot: Point = POINT_A) {
  const env = setup(spot);

  run(env.store, RENAME);
  env.clock.wait(100);
  select(env.store, 'e_1');
  focus();

  return env;
}

function fresh() {
  const env = setup();

  select(env.store, 'e_1');
  focus();

  return env;
}

function client(spot: Point) {
  const [x = 0, y = 0, zoom = 1] = document
    .querySelector('[data-canvas-viewport]')!
    .getAttribute('data-canvas-viewport')!
    .split(',')
    .map(Number);

  return { clientX: spot.x * zoom + x, clientY: spot.y * zoom + y };
}

const POINTER = { pointerId: 1, button: 0, buttons: 1 };

function grab(store: EditorStore) {
  return fireEvent.pointerDown(handles()[0]!, { ...POINTER, ...client(firstBend(store)!) });
}

function moveTo(spot: Point) {
  return fireEvent.pointerMove(handles()[0]!, { ...POINTER, ...client(spot) });
}

function release() {
  return fireEvent.pointerUp(handles()[0]!, { pointerId: 1 });
}

describe('what stays one series', () => {
  type Env = ReturnType<typeof setup>;
  const cases: {
    title: string;
    from?: Point;
    act: (environment: Env) => void | Promise<void>;
    to: Point;
  }[] = [
    {
      title: '→, ↓, Shift+←',
      to: { x: 156, y: 84 },
      act: ({ clock }) => {
        press(ARROW_RIGHT);
        clock.wait(100);
        press('ArrowDown');
        clock.wait(100);
        press('ArrowLeft', { shiftKey: true });
      },
    },
    {
      title: '→ and ↓ held',
      to: { x: 216, y: 108 },
      act: ({ clock }) => {
        const keys = [ARROW_RIGHT, ARROW_RIGHT, 'ArrowDown', 'ArrowDown', 'ArrowDown'];

        keys.forEach((key, i) => {
          press(key, { repeat: i === 1 || i > 2 });
          clock.wait(100);
        });
      },
    },
    {
      title: '→ ten times, 900 ms apart',
      to: { x: 312, y: 72 },
      act: ({ clock }) => {
        for (let i = 0; i < 10; i++) {
          if (i > 0) {
            clock.wait(900);
          }

          press(ARROW_RIGHT);
        }
      },
    },
    {
      title: '→, exactly 1000 ms, →',
      to: { x: 216, y: 72 },
      act: ({ clock }) => {
        press(ARROW_RIGHT);
        clock.wait(1000);
        press(ARROW_RIGHT);
      },
    },
    {
      title: '→, Tab to handle 2, Shift+Tab back, →',
      to: { x: 216, y: 72 },
      act: async ({ clock }) => {
        press(ARROW_RIGHT);
        clock.wait(100);
        await userEvent.tab();
        expect(document.activeElement).toBe(handles()[1]);
        await userEvent.tab({ shift: true });
        expect(document.activeElement).toBe(handles()[0]);
        press(ARROW_RIGHT);
      },
    },
    {
      title: '→, selection cleared and set again, →',
      to: { x: 216, y: 72 },
      act: ({ store, clock }) => {
        press(ARROW_RIGHT);
        clock.wait(100);
        select(store, null);
        expect(handles()).toHaveLength(0);
        select(store, 'e_1');
        focus();
        press(ARROW_RIGHT);
      },
    },
    {
      title: '→, keys with no action (Shift, Home, a), →',
      to: { x: 216, y: 72 },
      act: ({ clock }) => {
        press(ARROW_RIGHT);
        clock.wait(100);

        for (const key of ['Shift', 'Home', 'a']) {
          press(key);
        }

        clock.wait(100);
        press(ARROW_RIGHT);
      },
    },
    {
      title: '→, a click on the handle with no mouse movement, →',
      to: { x: 216, y: 72 },
      act: ({ store, clock }) => {
        press(ARROW_RIGHT);
        clock.wait(100);
        grab(store);
        release();
        fireEvent.click(handles()[0]!);
        focus();
        press(ARROW_RIGHT);
      },
    },
    {
      title: 'an off-grid bend: →, →',
      from: { x: 197, y: 75 },
      to: { x: 216, y: 75 },
      act: ({ clock }) => {
        press(ARROW_RIGHT);
        clock.wait(100);
        press(ARROW_RIGHT);
      },
    },
  ];

  it.each(cases.map((entry) => [entry.title, entry] as const))(
    '%s',
    async (_title, { from = POINT_A, act: does, to }) => {
      const env = withPrior(from);
      const { store } = env;

      await does(env);
      expect(firstBend(store)).toEqual(to);
      undoInAct(store);
      expect(firstBend(store)).toEqual(from);
      expect(nodeName(store)).toBe('Renamed');
      redoInAct(store);
      expect(firstBend(store)).toEqual(to);
      undoInAct(store);
      undoInAct(store);
      expect(nodeName(store)).toBe('Chat UI');
      expect(store.getState().canUndo).toBe(false);
    },
  );

  it('an edge with one bend: a series on it is one step', () => {
    const { store, clock } = setup();

    select(store, 'e_2');
    focus();
    press(ARROW_RIGHT);
    clock.wait(100);
    press(ARROW_RIGHT);
    expect(bends(store, 'e_2')).toEqual([{ x: 120, y: 96 }]);
    undoInAct(store);
    expect(bends(store, 'e_2')).toEqual(OTHER);
    expect(store.getState().canUndo).toBe(false);
  });
});

it('a series that returns the bend to its place keeps the step and leaves the previous action alone', () => {
  const { store, clock } = withPrior();

  press(ARROW_RIGHT);
  clock.wait(100);
  press('ArrowLeft');
  expect(firstBend(store)).toEqual(POINT_A);
  expect(store.getState().canUndo).toBe(true);
  undoInAct(store);
  expect(firstBend(store)).toEqual(POINT_A);
  expect(nodeName(store)).toBe('Renamed');
  undoInAct(store);
  expect(nodeName(store)).toBe('Chat UI');
  expect(store.getState().canUndo).toBe(false);
});

describe('a pause and a save start a new step', () => {
  it.each([
    { title: '1001 ms', dirty: true, between: (_: EditorStore, wait: () => void) => wait() },
    {
      title: 'a finished save',
      dirty: false,
      between: (store: EditorStore) => act(() => store.getState().markSaved()),
    },
  ])('$title', ({ between, dirty }) => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    between(store, () => clock.wait(1001));
    press(ARROW_RIGHT);
    expect(firstBend(store)).toEqual({ x: 216, y: 72 });
    undoInAct(store);
    expect(firstBend(store)).toEqual({ x: 204, y: 72 });
    expect(store.getState().isDirty).toBe(dirty);
    undoInAct(store);
    expect(firstBend(store)).toEqual(POINT_A);
    expect(store.getState().canUndo).toBe(false);
  });
});

function contractPath(store: EditorStore) {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(phase.kind);
  }

  return (phase.doc.edges['e_1']![0] as unknown as { path: string }).path;
}

describe('another edit between presses starts a new step', () => {
  const pointAt = (x: number, y = 72): Point => ({ x, y });

  function unwind(store: EditorStore, states: (() => void)[]) {
    for (const check of states) {
      undoInAct(store);
      check();
    }

    expect(store.getState().canUndo).toBe(false);
  }

  const is =
    (store: EditorStore, one: Point[], two: Point[] = OTHER) =>
    () => {
      expect(bends(store)).toEqual(one);
      expect(bends(store, 'e_2')).toEqual(two);
    };

  it('a node is renamed', () => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    clock.wait(100);
    run(store, RENAME);
    clock.wait(100);
    press(ARROW_RIGHT);

    unwind(store, [
      () => {
        is(store, [pointAt(204), POINT_B])();
        expect(nodeName(store)).toBe('Renamed');
      },
      () => expect(nodeName(store)).toBe('Chat UI'),
      is(store, [POINT_A, POINT_B]),
    ]);
  });

  it('→ on handle 2 of the same edge (a real Tab)', async () => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    clock.wait(100);
    await userEvent.tab();
    press(ARROW_RIGHT);
    clock.wait(100);
    await userEvent.tab({ shift: true });
    press(ARROW_RIGHT);
    unwind(store, [
      is(store, [pointAt(204), pointAt(228)]),
      is(store, [pointAt(204), POINT_B]),
      is(store, [POINT_A, POINT_B]),
    ]);
  });

  it('→ on the bend with the same index of another edge', () => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    clock.wait(100);
    select(store, 'e_2');
    focus();
    press(ARROW_RIGHT);
    clock.wait(100);
    select(store, 'e_1');
    focus();
    press(ARROW_RIGHT);
    unwind(store, [
      is(store, [pointAt(204), POINT_B], [{ x: 108, y: 96 }]),
      is(store, [pointAt(204), POINT_B]),
      is(store, [POINT_A, POINT_B]),
    ]);
  });

  it('handle 1 is dragged by mouse', () => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    clock.wait(100);
    grab(store);
    moveTo({ x: 240, y: 240 });
    release();
    focus();
    press(ARROW_RIGHT);
    expect(firstBend(store)).toEqual({ x: 252, y: 240 });
    unwind(store, [
      is(store, [pointAt(240, 240), POINT_B]),
      is(store, [pointAt(204), POINT_B]),
      is(store, [POINT_A, POINT_B]),
    ]);
  });

  it('Delete on handle 1: bend B became handle 1', () => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    clock.wait(100);
    press('Delete');
    clock.wait(100);
    focus();
    press(ARROW_RIGHT);
    expect(bends(store)).toEqual([pointAt(228)]);
    unwind(store, [
      is(store, [POINT_B]),
      is(store, [pointAt(204), POINT_B]),
      is(store, [POINT_A, POINT_B]),
    ]);
  });

  it('a bend is inserted before A by a double click on the line', () => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    clock.wait(100);
    const line = document.querySelector(
      '[data-edge-id="e_1"] path.react-flow__edge-path, .react-flow__edge[data-id="e_1"] path.react-flow__edge-path',
    )!;

    fireEvent.doubleClick(line, client({ x: 204, y: 48 }));
    const inserted = bends(store);

    expect(inserted).toHaveLength(3);
    expect(inserted.slice(1)).toEqual([pointAt(204), POINT_B]);
    clock.wait(100);
    focus(0);
    press(ARROW_RIGHT);
    expect(firstBend(store)).not.toEqual(inserted[0]);
    unwind(store, [
      is(store, inserted),
      is(store, [pointAt(204), POINT_B]),
      is(store, [POINT_A, POINT_B]),
    ]);
  });

  it('a contract field of the edge is changed', () => {
    const doc = {
      formatVersion: 1,
      schemaId: 'sch_1',
      edges: { e_1: [{ id: 'h1', form: 'http', method: 'GET', path: '/x' }] },
    } as unknown as ContractsFile;
    const { store, clock } = setup(POINT_A, (editorStore) => {
      const token = editorStore.getState().beginContractsLoad();

      editorStore.getState().settleContractsLoad(token, { kind: 'doc', doc });
    });
    const path = () => contractPath(store);

    select(store, 'e_1');
    focus();
    press(ARROW_RIGHT);
    clock.wait(100);
    run(store, {
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'h1',
      path: ['path'],
      value: '/z',
    });
    clock.wait(100);
    press(ARROW_RIGHT);
    expect(path()).toBe('/z');

    unwind(store, [
      () => {
        is(store, [pointAt(204), POINT_B])();
        expect(path()).toBe('/z');
      },
      () => {
        is(store, [pointAt(204), POINT_B])();
        expect(path()).toBe('/x');
      },
      is(store, [POINT_A, POINT_B]),
    ]);
  });
});

describe('undo and redo in the middle of a series end it', () => {
  it.each([
    { title: '→, →, undo, →', steps: ['p', 'p', 'u', 'p'], to: 204, back: [192] },
    {
      title: '→, →, undo, redo, →',
      steps: ['p', 'p', 'u', 'r', 'p'],
      to: 228,
      back: [216, 192],
    },
    { title: 'held: →, →, undo, →, →', steps: ['p', 'h', 'u', 'h', 'h'], to: 216, back: [192] },
  ])('$title', ({ steps, to, back }) => {
    const { store, clock } = withPrior();

    for (const step of steps) {
      if (step === 'u') {
        undoInAct(store);
      } else if (step === 'r') {
        redoInAct(store);
      } else {
        press(ARROW_RIGHT, { repeat: step === 'h' });
      }

      clock.wait(100);
    }

    expect(firstBend(store)).toEqual({ x: to, y: 72 });
    expect(store.getState().canRedo).toBe(false);

    for (const x of back) {
      undoInAct(store);
      expect(firstBend(store)).toEqual({ x, y: 72 });
      expect(nodeName(store)).toBe('Renamed');
    }

    undoInAct(store);
    expect(nodeName(store)).toBe('Chat UI');
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('an arrow key and a drag of one handle at the same time', () => {
  it.each([
    {
      title: 'dragged, button not released, →, →',
      first: false,
      back: [
        [240, 240],
        [192, 72],
      ],
    },
    {
      title: '→, dragged, button not released, →, →',
      first: true,
      back: [
        [240, 240],
        [204, 72],
        [192, 72],
      ],
    },
  ])('$title', ({ first, back }) => {
    const { store, clock } = fresh();

    if (first) {
      press(ARROW_RIGHT);
    }

    clock.wait(100);
    grab(store);
    moveTo({ x: 240, y: 240 });
    clock.wait(100);
    press(ARROW_RIGHT);
    clock.wait(100);
    press(ARROW_RIGHT);
    moveTo({ x: 360, y: 360 });
    release();
    expect(firstBend(store)).toEqual({ x: 264, y: 240 });

    for (const [x, y] of back) {
      undoInAct(store);
      expect(firstBend(store)).toEqual({ x, y });
    }

    expect(store.getState().canUndo).toBe(false);
  });
});

it('a long hold is one step of 200, earlier edits are not pushed out', () => {
  const { store, clock } = setup(POINT_A, (editorStore, wait) => {
    for (let i = 1; i <= 200; i++) {
      wait();
      const result = editorStore.getState().dispatch({
        type: 'addNode',
        args: { id: `x${i}`, type: 'service', name: `X${i}`, position: { x: 2000, y: i * 100 } },
      });

      if (!result.ok) {
        throw result.error;
      }
    }
  });
  const added = () =>
    store
      .getState()
      .schema.nodes.map((node) => node.id)
      .filter((id) => id.startsWith('x'));

  select(store, 'e_1');
  focus();

  for (let i = 0; i < 250; i++) {
    clock.wait(33);
    press(ARROW_RIGHT, { repeat: i > 0 });
  }

  expect(firstBend(store)).toEqual({ x: 3192, y: 72 });
  undoInAct(store);
  expect(firstBend(store)).toEqual(POINT_A);
  expect(added()).toHaveLength(200);
  let more = 0;

  while (store.getState().canUndo) {
    act(() => store.getState().undo());
    more++;
  }

  expect(more).toBe(199);
  expect(added()).toEqual(['x1']);
}, 120_000);

describe('the bend merging contract is not widened', () => {
  const set = (id: string, x = 1): EditorCommand => ({
    type: 'setEdgeWaypoints',
    id,
    waypoints: [{ x, y: 0 }],
  });

  it('without the flags and with keyboard alone: null', () => {
    expect(mergePolicy(set('e1'))).toBeNull();
    expect(mergePolicy(set('e1'), {})).toBeNull();
    expect(mergePolicy(set('e1'), { isFromKeyboard: true })).toBeNull();
  });

  it('gesture: the key is as before', () => {
    expect(mergePolicy(set('e1'), { gesture: 'g1' })).toEqual({
      key: JSON.stringify(['edge', 'e1', 'waypoints-drag', 'g1']),
      isGesture: true,
    });
  });

  it('index 0: not null, not the gesture, one key for any points', () => {
    const zero = mergePolicy(set('e1', 1), { arrowBend: 0 });

    expect(zero).not.toBeNull();
    expect(zero!.isGesture).toBe(false);
    expect(mergePolicy(set('e1', 50), { arrowBend: 0 })!.key).toBe(zero!.key);
  });

  it('another index, another edge, gesture "0" and other commands give other keys', () => {
    const keys = [
      mergePolicy(set('e1'), { arrowBend: 0 }),
      mergePolicy(set('e1'), { arrowBend: 1 }),
      mergePolicy(set('e2'), { arrowBend: 0 }),
      mergePolicy(set('e1'), { gesture: '0' }),
      mergePolicy({ type: 'updateEdge', id: 'e1', patch: { name: 'x' } }),
      mergePolicy({ type: 'updateNode', id: 'e1', patch: { name: 'x' } }),
      mergePolicy({ type: 'renameSchema', name: 'x' }),
      mergePolicy({ type: 'moveNodes', moves: [{ id: 'e1', x: 0, y: 0 }] } as EditorCommand, {
        isFromKeyboard: true,
      }),
    ];

    for (const policy of keys) {
      expect(policy).not.toBeNull();
    }

    expect(new Set(keys.map((policy) => policy!.key)).size).toBe(keys.length);
  });

  it.each([
    { type: 'moveNodes', moves: [{ id: 'a', x: 0, y: 0 }] },
    { type: 'addNode', args: { id: 'z', type: 'service', name: 'Z', position: { x: 0, y: 0 } } },
    { type: 'renameSchema', name: 'R' },
  ] as EditorCommand[])('the bend index does not change the answer for $type', (command) => {
    expect(mergePolicy(command, { arrowBend: 0 })).toEqual(mergePolicy(command));
  });
});

describe('adding, deleting and resetting bends stay separate steps', () => {
  function twoSteps(store: EditorStore, first: (now: Point[]) => void) {
    undoInAct(store);
    first(bends(store));
    undoInAct(store);
    expect(bends(store)).toEqual([POINT_A, POINT_B]);
    expect(store.getState().canUndo).toBe(false);
  }

  it('Delete and Delete on handle 1', () => {
    const { store, clock } = fresh();

    press('Delete');
    clock.wait(100);
    focus();
    press('Delete');
    expect(bends(store)).toEqual([]);
    twoSteps(store, (now) => expect(now).toEqual([POINT_B]));
  });

  it('a double click on handle 1 twice', () => {
    const { store, clock } = fresh();

    fireEvent.doubleClick(handles()[0]!);
    clock.wait(100);
    fireEvent.doubleClick(handles()[0]!);
    expect(bends(store)).toEqual([]);
    twoSteps(store, (now) => expect(now).toEqual([POINT_B]));
  });

  it('two bends added by double clicks on the line', () => {
    const { store, clock } = fresh();
    const line = () =>
      document.querySelector('.react-flow__edge[data-id="e_1"] path.react-flow__edge-path')!;

    fireEvent.doubleClick(line(), client({ x: 204, y: 72 }));
    expect(bends(store)).toHaveLength(3);
    clock.wait(100);
    fireEvent.doubleClick(line(), client({ x: 204, y: 48 }));
    expect(bends(store)).toHaveLength(4);
    twoSteps(store, (now) => expect(now).toHaveLength(3));
  });

  it('→ and "Reset bends" (the inspector command: setEdgeWaypoints with an empty list)', () => {
    const { store, clock } = fresh();

    press(ARROW_RIGHT);
    clock.wait(100);
    run(store, { type: 'setEdgeWaypoints', id: 'e_1', waypoints: [] });
    expect(bends(store)).toEqual([]);
    twoSteps(store, (now) => expect(now).toEqual([{ x: 204, y: 72 }, POINT_B]));
  });
});
