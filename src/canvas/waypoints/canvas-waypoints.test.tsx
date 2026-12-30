import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor';
import { initI18n, setLanguage } from '@/i18n';
import { ModelError } from '@/model/ops';
import { sampleSchema } from '@/canvas/testing/fixtures';
import {
  SHEET_HEIGHT,
  SHEET_WIDTH,
  mountSheet,
  stubSheetDom,
  toClientPoint,
} from '@/canvas/testing/fixtures-dom';
import { HANDLE_SIZE, SNAP_STEP, WAYPOINT_LARGE_STEP, snapToGrid } from '@/canvas/metrics';
import { isBendDragged } from './bend-drag';
import { GHOST_CLICK_DELAY } from './waypoint-ghosts';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(cleanup);

const BENDS = [
  { x: 192, y: 72 },
  { x: 216, y: 72 },
];

/** `e_1` with two bends, so that it has handles to show. */
function bentSchema(): SchemaFile {
  const schema = sampleSchema();

  schema.layout.edges['e_1'] = { waypoints: BENDS.map((bend) => ({ ...bend })) };

  return schema;
}

function mount(
  schema: SchemaFile = bentSchema(),
  props: { shouldShowHandles?: boolean; onCommandRejected?: (error: unknown) => void } = {},
): EditorStore {
  return mountSheet(createEditorStore(schema), props);
}

function select(store: EditorStore, edges: string[]) {
  act(() => store.getState().select({ nodes: [], edges }));
}

function bends(store: EditorStore) {
  return store.getState().schema.layout.edges['e_1']?.waypoints;
}

function handleElements() {
  return screen.queryAllByTestId('canvas-waypoint');
}

function handleAt(index: number) {
  return handleElements()[index] as unknown as SVGGElement;
}

function edgeElement() {
  return screen.getByTestId('canvas-edge');
}

function linePath() {
  return edgeElement().querySelector('path.react-flow__edge-path') as SVGPathElement;
}

function dragTo(element: Element, ...points: { x: number; y: number }[]) {
  fireEvent.pointerDown(element, {
    pointerId: 1,
    button: 0,
    buttons: 1,
    ...toClientPoint(BENDS[0]!),
  });

  for (const point of points) {
    fireEvent.pointerMove(element, { pointerId: 1, buttons: 1, ...toClientPoint(point) });
  }

  fireEvent.pointerUp(element, { pointerId: 1 });
}

/** A drag that is not finished: the button goes down and the pointer moves, but no pointerup comes. */
function dragWithoutEnd(element: Element, ...points: { x: number; y: number }[]) {
  fireEvent.pointerDown(element, {
    pointerId: 1,
    button: 0,
    buttons: 1,
    ...toClientPoint(BENDS[0]!),
  });

  for (const point of points) {
    fireEvent.pointerMove(element, { pointerId: 1, buttons: 1, ...toClientPoint(point) });
  }
}

/** Every straight run of the drawn path, and both halves of each rounded corner, is horizontal or vertical. */
function expectRightAngled(pathData: string) {
  let previous: { x: number; y: number } | null = null;
  let runs = 0;

  for (const match of pathData.matchAll(/([MLQ])((?: -?[\d.]+)+)/g)) {
    const numbers = (match[2] ?? '').trim().split(' ').map(Number);
    const points = [];

    for (let i = 0; i < numbers.length; i += 2) {
      points.push({ x: numbers[i] ?? 0, y: numbers[i + 1] ?? 0 });
    }

    for (const point of points) {
      if (previous !== null) {
        expect(
          previous.x === point.x || previous.y === point.y,
          `${pathData}: ${JSON.stringify(previous)} -> ${JSON.stringify(point)}`,
        ).toBe(true);
        runs++;
      }

      previous = point;
    }
  }

  expect(runs).toBeGreaterThan(2);
}

describe('Canvas bend handles: who has them', () => {
  it('shows none on an edge that is not selected', () => {
    mount();
    expect(handleElements()).toHaveLength(0);
  });

  it('shows one per bend on the selected edge, at the bend, and takes them away with the selection', () => {
    const store = mount();

    select(store, ['e_1']);
    expect(handleElements()).toHaveLength(2);
    expect(handleElements().map((element) => element.getAttribute('transform'))).toEqual([
      'translate(192 72)',
      'translate(216 72)',
    ]);
    expect(handleElements().map((element) => element.getAttribute('data-edge-id'))).toEqual([
      'e_1',
      'e_1',
    ]);
    select(store, []);
    expect(handleElements()).toHaveLength(0);
  });

  it('shows none on a selected edge that has no bends', () => {
    const store = mount(sampleSchema());

    select(store, ['e_1']);
    expect(handleElements()).toHaveLength(0);
  });

  it('shows none with handles={false}, the way the picture of the sheet is drawn', () => {
    const store = mount(bentSchema(), { shouldShowHandles: false });

    select(store, ['e_1']);
    expect(handleElements()).toHaveLength(0);
    expect(edgeElement().getAttribute('data-selected')).toBe('true');
  });

  it('shows them after a click on the edge, and a click with the multi-select key on a handle keeps the edge selected', () => {
    const store = mount();

    fireEvent.click(edgeElement());
    expect(handleElements()).toHaveLength(2);
    fireEvent.click(handleAt(0), { metaKey: true, ctrlKey: true });
    expect(store.getState().selection.edges).toEqual(['e_1']);
  });
});

describe('Canvas bend handles: a drag', () => {
  it('moves only its own bend, to the pointer snapped to the grid, and draws the line through it', () => {
    const store = mount();

    select(store, ['e_1']);
    const before = linePath().getAttribute('d');

    // 100,100 is not on the 12-step grid: it snaps to 96,96
    dragTo(handleAt(0), { x: 100, y: 100 });
    expect(bends(store)).toEqual([{ x: 96, y: 96 }, BENDS[1]]);
    expect(handleAt(0).getAttribute('transform')).toBe('translate(96 96)');
    const after = linePath().getAttribute('d');

    expect(after).not.toBe(before);
    // The corner of the line is at the bend (the curve of the rounded corner runs through it)
    expect(after).toContain('Q 96 96');
    expectRightAngled(after ?? '');
  });

  it('B-02: a bend dragged beyond the target node does not take the line through it: the arrow still points into the node', () => {
    const store = mount();

    select(store, ['e_1']);
    dragTo(handleAt(0), { x: 504, y: -60 });
    expect(bends(store)?.[0]).toEqual({ x: 504, y: -60 });
    const pathData = linePath().getAttribute('d') ?? '';

    expectRightAngled(pathData);
    // The last piece of the path comes to the left handle of the target (x 234, y 32) from the left
    const numbers = (pathData.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    const end = { x: numbers[numbers.length - 2], y: numbers[numbers.length - 1] };
    const before = { x: numbers[numbers.length - 4], y: numbers[numbers.length - 3] };

    expect(end).toEqual({ x: 234, y: 32 });
    expect(before.y).toBe(32);
    expect(before.x).toBeLessThan(234);
  });

  it('keeps every leg of the line horizontal or vertical after the move', () => {
    const store = mount();

    select(store, ['e_1']);
    dragTo(handleAt(1), { x: 150, y: 20 }, { x: 301, y: -50 });
    expect(bends(store)?.[1]).toEqual({ x: 300, y: -48 });
    expectRightAngled(linePath().getAttribute('d') ?? '');
  });

  it('is one history entry however many moves it has: one undo gives back the bends from before it', () => {
    const store = mount();

    select(store, ['e_1']);
    dragTo(
      handleAt(0),
      { x: 100, y: 100 },
      { x: 130, y: 70 },
      { x: 160, y: 40 },
      { x: 200, y: 40 },
    );
    expect(bends(store)).toEqual([{ x: 204, y: 36 }, BENDS[1]]);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canUndo).toBe(false);
    act(() => store.getState().redo());
    expect(bends(store)).toEqual([{ x: 204, y: 36 }, BENDS[1]]);
  });

  it('makes a new history entry for the next drag of the same handle', () => {
    const store = mount();

    select(store, ['e_1']);
    dragTo(handleAt(0), { x: 100, y: 100 }, { x: 120, y: 120 });
    dragTo(handleAt(0), { x: 240, y: 240 }, { x: 252, y: 252 });
    expect(bends(store)?.[0]).toEqual({ x: 252, y: 252 });
    act(() => store.getState().undo());
    expect(bends(store)?.[0]).toEqual({ x: 120, y: 120 });
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
  });

  it('moves nothing when the pointer moves without having gone down on a handle, or after it was released', () => {
    const store = mount();

    select(store, ['e_1']);
    fireEvent.pointerMove(handleAt(0), { pointerId: 1, ...toClientPoint({ x: 100, y: 100 }) });
    dragTo(handleAt(0));
    fireEvent.pointerMove(handleAt(0), { pointerId: 1, ...toClientPoint({ x: 100, y: 100 }) });
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canUndo).toBe(false);
  });

  it('does not remove the edge or select anything else', () => {
    const store = mount();

    select(store, ['e_1']);
    dragTo(handleAt(0), { x: 100, y: 100 });
    expect(store.getState().schema.edges).toHaveLength(1);
    expect(store.getState().selection.edges).toEqual(['e_1']);
  });
});

describe('Canvas bend handles: a drag that is cut off', () => {
  const entries = (store: EditorStore) => {
    let count = 0;

    while (store.getState().canUndo) {
      act(() => store.getState().undo());
      count += 1;
    }

    return count;
  };

  it('keeps the moves it has: the store holds where the pointer was, so nothing has to be finished', () => {
    const store = mount();

    select(store, ['e_1']);
    dragWithoutEnd(handleAt(0), { x: 100, y: 100 }, { x: 200, y: 40 });
    expect(bends(store)).toEqual([{ x: 204, y: 36 }, BENDS[1]]);
    expect(store.getState().isDirty).toBe(true);
  });

  it('is over when a move comes with no button pressed: the lost pointerup does not leave the bend following the pointer', () => {
    const store = mount();

    select(store, ['e_1']);
    dragWithoutEnd(handleAt(0), { x: 100, y: 100 });
    fireEvent.pointerMove(handleAt(0), {
      pointerId: 1,
      buttons: 0,
      ...toClientPoint({ x: 300, y: 300 }),
    });
    fireEvent.pointerMove(handleAt(0), {
      pointerId: 1,
      buttons: 1,
      ...toClientPoint({ x: 400, y: 400 }),
    });
    expect(bends(store)).toEqual([{ x: 96, y: 96 }, BENDS[1]]);
  });

  it('is over when the handle loses the pointer capture', () => {
    const store = mount();

    select(store, ['e_1']);
    dragWithoutEnd(handleAt(0), { x: 100, y: 100 });
    fireEvent.lostPointerCapture(handleAt(0), { pointerId: 1 });
    fireEvent.pointerMove(handleAt(0), {
      pointerId: 1,
      buttons: 1,
      ...toClientPoint({ x: 400, y: 400 }),
    });
    expect(bends(store)).toEqual([{ x: 96, y: 96 }, BENDS[1]]);
  });

  it('does not stick to what follows: a key press or the next drag is an entry of its own', () => {
    const store = mount();

    select(store, ['e_1']);
    dragWithoutEnd(handleAt(0), { x: 100, y: 100 }, { x: 120, y: 120 });
    // The next drag starts without the end of the first
    dragWithoutEnd(handleAt(0), { x: 240, y: 240 });
    handleAt(0).focus();
    fireEvent.keyDown(handleAt(0), { key: 'ArrowRight' });
    expect(bends(store)?.[0]).toEqual({ x: 252, y: 240 });
    act(() => store.getState().undo());
    expect(bends(store)?.[0]).toEqual({ x: 240, y: 240 });
    act(() => store.getState().undo());
    expect(bends(store)?.[0]).toEqual({ x: 120, y: 120 });
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canUndo).toBe(false);
  });

  it('is no entry and no change when the handle is pressed and released where it was', () => {
    const store = mount();

    select(store, ['e_1']);
    dragTo(handleAt(0));
    dragTo(handleAt(0), BENDS[0]!);
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().isDirty).toBe(false);
    expect(entries(store)).toBe(0);
  });

  it('puts no listener on the window or the document', () => {
    const store = mount();

    select(store, ['e_1']);
    const added: string[] = [];
    const spies = [window, document].map((target) =>
      vi.spyOn(target, 'addEventListener').mockImplementation((type) => {
        added.push(type);
      }),
    );

    dragWithoutEnd(handleAt(0), { x: 100, y: 100 });
    fireEvent.pointerUp(handleAt(0), { pointerId: 1 });

    for (const spy of spies) {
      spy.mockRestore();
    }

    expect(added).toEqual([]);
    expect(bends(store)?.[0]).toEqual({ x: 96, y: 96 });
  });

  it('leaves nothing behind when the sheet goes away in the middle of it: the dead handle writes nowhere', () => {
    const store = mount();

    select(store, ['e_1']);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dead = handleAt(0);

    dragWithoutEnd(dead, { x: 100, y: 100 });
    const seen = vi.fn();
    const unsubscribe = store.subscribe(seen);

    cleanup();
    fireEvent.pointerMove(dead, { pointerId: 1, buttons: 1, ...toClientPoint({ x: 400, y: 400 }) });
    fireEvent.pointerUp(dead, { pointerId: 1 });
    unsubscribe();
    expect(seen).not.toHaveBeenCalled();
    expect(bends(store)).toEqual([{ x: 96, y: 96 }, BENDS[1]]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('Canvas bend handles: adding and removing by the mouse', () => {
  it('adds a bend on the line by a double click, as one command that one undo takes back', () => {
    const store = mount(sampleSchema());

    // The first leg runs from the right side of n_ui (184,32) to the right side of n_ext's left side (240,32)
    fireEvent.doubleClick(linePath(), toClientPoint({ x: 205, y: 32 }));
    expect(bends(store)).toEqual([{ x: 204, y: 32 }]);
    expect(store.getState().canUndo).toBe(true);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual([]);
    expect(store.getState().canUndo).toBe(false);
  });

  it('puts the new bend between the bends it lies between, and the line keeps its shape', () => {
    const store = mount();
    const before = linePath().getAttribute('d');

    // On the straight stretch between the two bends
    fireEvent.doubleClick(linePath(), toClientPoint({ x: 205, y: 75 }));
    expect(bends(store)).toEqual([BENDS[0], { x: 204, y: 72 }, BENDS[1]]);
    expect(linePath().getAttribute('d')).toBe(before);
  });

  it('shows the handles of the edge that has got its first bend', () => {
    const store = mount(sampleSchema());

    fireEvent.click(edgeElement());
    expect(handleElements()).toHaveLength(0);
    fireEvent.doubleClick(linePath(), toClientPoint({ x: 205, y: 32 }));
    expect(handleElements()).toHaveLength(1);
    expect(store.getState().selection.edges).toEqual(['e_1']);
  });

  it('adds no bend with handles={false}', () => {
    const store = mount(sampleSchema(), { shouldShowHandles: false });

    fireEvent.doubleClick(linePath(), toClientPoint({ x: 205, y: 32 }));
    expect(bends(store)).toEqual([]);
  });

  it('removes a bend by a double click on its handle, and adds none', () => {
    const store = mount();

    select(store, ['e_1']);
    fireEvent.doubleClick(handleAt(0));
    expect(bends(store)).toEqual([BENDS[1]]);
    expect(handleElements()).toHaveLength(1);
    expect(store.getState().schema.edges).toHaveLength(1);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
  });
});

describe('Canvas bend handles: the keyboard', () => {
  it('lets Tab go through the handles of the selected edge, one after the other', async () => {
    const store = mount();

    select(store, ['e_1']);
    edgeElement().focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(handleAt(0));
    await userEvent.tab();
    expect(document.activeElement).toBe(handleAt(1));
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(handleAt(0));
  });

  it('gives each handle a spoken name in English, Russian and Ukrainian', async () => {
    const store = mount();

    select(store, ['e_1']);
    expect(handleElements().map((element) => element.getAttribute('aria-label'))).toEqual([
      'Bend 1 of 2',
      'Bend 2 of 2',
    ]);
    expect(handleAt(0).getAttribute('role')).toBe('button');
    await act(() => setLanguage('ru'));
    expect(handleElements().map((element) => element.getAttribute('aria-label'))).toEqual([
      'Излом 1 из 2',
      'Излом 2 из 2',
    ]);
    await act(() => setLanguage('uk'));
    expect(handleElements().map((element) => element.getAttribute('aria-label'))).toEqual([
      'Злам 1 з 2',
      'Злам 2 з 2',
    ]);
    await act(() => setLanguage('en'));
  });

  it.each([
    ['{ArrowRight}', { x: 192 + SNAP_STEP, y: 72 }],
    ['{ArrowLeft}', { x: 192 - SNAP_STEP, y: 72 }],
    ['{ArrowDown}', { x: 192, y: 72 + SNAP_STEP }],
    ['{ArrowUp}', { x: 192, y: 72 - SNAP_STEP }],
    ['{Shift>}{ArrowRight}{/Shift}', { x: 192 + WAYPOINT_LARGE_STEP, y: 72 }],
    ['{Shift>}{ArrowUp}{/Shift}', { x: 192, y: 72 - WAYPOINT_LARGE_STEP }],
  ])('%s moves the focused bend by a grid step, Shift by a large one', async (keys, expected) => {
    const store = mount();

    select(store, ['e_1']);
    act(() => handleAt(0).focus());
    await userEvent.keyboard(keys);
    expect(bends(store)).toEqual([expected, BENDS[1]]);
    expect(expected.x % SNAP_STEP).toBe(0);
    expect(expected.y % SNAP_STEP).toBe(0);
    expect(WAYPOINT_LARGE_STEP % SNAP_STEP).toBe(0);
    // One press is one history entry
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
  });

  it('takes a series of arrow presses on one handle back with one undo', async () => {
    const store = mount();

    select(store, ['e_1']);
    act(() => handleAt(0).focus());
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(bends(store)?.[0]).toEqual({ x: 192 + 2 * SNAP_STEP, y: 72 });
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canUndo).toBe(false);
    act(() => store.getState().redo());
    expect(bends(store)?.[0]).toEqual({ x: 192 + 2 * SNAP_STEP, y: 72 });
  });

  it('starts another entry for an arrow press more than 1 s after the one before', () => {
    let time = 0;
    const store = mountSheet(createEditorStore(bentSchema(), { now: () => time }));

    select(store, ['e_1']);
    fireEvent.keyDown(handleAt(0), { key: 'ArrowRight' });
    time += 1001;
    fireEvent.keyDown(handleAt(0), { key: 'ArrowRight' });
    act(() => store.getState().undo());
    expect(bends(store)?.[0]).toEqual({ x: 192 + SNAP_STEP, y: 72 });
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canUndo).toBe(false);
  });

  it('puts a bend that is off the grid on the grid along the arrow only', async () => {
    const schema = bentSchema();

    schema.layout.edges['e_1'] = { waypoints: [{ x: 197, y: 75 }] };
    const store = mount(schema);

    select(store, ['e_1']);
    act(() => handleAt(0).focus());
    await userEvent.keyboard('{ArrowRight}');
    expect(bends(store)).toEqual([{ x: 204, y: 75 }]);
  });

  it.each(['{Delete}', '{Backspace}'])(
    '%s on a focused handle removes the bend, and neither the edge nor a node',
    async (key) => {
      const store = mount();

      select(store, ['e_1']);
      act(() => handleAt(0).focus());
      await userEvent.keyboard(key);
      expect(bends(store)).toEqual([BENDS[1]]);
      // Give a delete of the edge, if it were queued, the time React Flow takes for it
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(store.getState().schema.edges).toHaveLength(1);
      expect(store.getState().schema.nodes).toHaveLength(4);
      expect(screen.getAllByTestId('canvas-edge')).toHaveLength(1);
      expect(store.getState().selection.edges).toEqual(['e_1']);
      act(() => store.getState().undo());
      expect(bends(store)).toEqual(BENDS);
    },
  );

  it('keeps the focus on the sheet after a Delete: on the next handle, and on the previous one for the last', async () => {
    const store = mount();

    select(store, ['e_1']);
    act(() => handleAt(1).focus());
    await userEvent.keyboard('{Delete}');
    expect(document.activeElement).toBe(handleAt(0));
    await userEvent.keyboard('{Delete}');
    expect(bends(store)).toEqual([]);
    expect(document.activeElement).toBe(edgeElement());
    expect(store.getState().schema.edges).toHaveLength(1);
  });

  it('still removes the edge by Delete when the edge itself has the focus', async () => {
    const store = mount();

    select(store, ['e_1']);
    act(() => edgeElement().focus());
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(store.getState().schema.edges).toEqual([]));
    expect(bends(store)).toBeUndefined();
  });

  it('does not let the keys of a handle reach anything else: no selection change on an arrow', async () => {
    const store = mount();

    select(store, ['e_1']);
    act(() => handleAt(0).focus());
    await userEvent.keyboard('{ArrowDown}');
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_1'] });
    expect(store.getState().schema.nodes.map((node) => node.id)).toEqual([
      'n_ui',
      'n_ext',
      'n_note',
      'n_odd',
    ]);
  });
});

describe('Canvas bend handles: a rejected command', () => {
  it('is reported through onCommandRejected, and the bends stay as they were', () => {
    const onCommandRejected = vi.fn();
    const store = mount(bentSchema(), { onCommandRejected });

    select(store, ['e_1']);
    const error = new ModelError('not_found', 'no such edge');

    act(() => store.setState({ dispatch: () => ({ ok: false, error }) }));
    dragTo(handleAt(0), { x: 100, y: 100 });
    expect(onCommandRejected).toHaveBeenCalledWith(error);
    expect(bends(store)).toEqual(BENDS);
  });
});

function ghostElements() {
  return screen.queryAllByTestId('canvas-waypoint-ghost');
}

/** `e_1` over a long way (190 to 474 on the row 32), so that its name leaves room for the ghosts. */
function wideSchema(waypoints: { x: number; y: number }[] = []): SchemaFile {
  const schema = sampleSchema();

  schema.layout.nodes['n_ext'] = { x: 480, y: 0 };
  schema.layout.edges['e_1'] = { waypoints };

  return schema;
}

const WIDE_BENDS = [
  { x: 300, y: 80 },
  { x: 396, y: 80 },
];

/** `jsdom` has no layout: the box of the name (the layout size of the element) is the one a test gives it. */
function sizeLabel(width: number, height: number) {
  const size = (own: number, other: number) =>
    function (this: HTMLElement) {
      return this.dataset['testid'] === 'canvas-edge-label' ? own : other;
    };

  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: size(width, SHEET_WIDTH) },
    offsetHeight: { configurable: true, get: size(height, SHEET_HEIGHT) },
  });
}

function labelElement() {
  return screen.getByTestId('canvas-edge-label');
}

function placeOf(element: Element) {
  const [x = NaN, y = NaN] =
    (element.getAttribute('transform') ?? '').match(/-?\d+/g)?.map(Number) ?? [];

  return { x, y };
}

describe('Canvas bend ghosts', () => {
  beforeEach(() => sizeLabel(40, 16));

  afterEach(() => {
    Object.defineProperties(HTMLElement.prototype, {
      offsetWidth: { configurable: true, get: () => SHEET_WIDTH },
      offsetHeight: { configurable: true, get: () => SHEET_HEIGHT },
    });
  });

  it('shows none on an edge that is not selected, and none with handles={false}', () => {
    const store = mount(wideSchema());

    expect(ghostElements()).toHaveLength(0);
    select(store, ['e_1']);
    expect(ghostElements()).toHaveLength(1);
    select(store, []);
    expect(ghostElements()).toHaveLength(0);
    cleanup();
    const plain = mount(wideSchema(), { shouldShowHandles: false });

    select(plain, ['e_1']);
    expect(ghostElements()).toHaveLength(0);
  });

  it('shows one on a selected edge with no bends, off the name, on the grid, named for the screen reader', () => {
    const store = mount(wideSchema());

    select(store, ['e_1']);
    expect(ghostElements()).toHaveLength(1);
    const ghost = ghostElements()[0]!;
    const place = placeOf(ghost);

    expect(place.y).toBe(32);
    expect(place.x % SNAP_STEP).toBe(0);
    // The name is 40 wide on the middle of the line (332)
    expect(Math.abs(place.x - 332)).toBeGreaterThan(20);
    expect(ghost.getAttribute('aria-label')).toBe('Add bend');
    expect(ghost.getAttribute('tabindex')).toBeNull();
    expect(handleElements()).toHaveLength(0);
  });

  it('shows none on an edge whose only leg the name covers', () => {
    const store = mount(sampleSchema());

    select(store, ['e_1']);
    expect(ghostElements()).toHaveLength(0);
  });

  it('shows one on each leg of an edge with bends, those between the handles included, and leaves the handles alone', () => {
    const store = mount(wideSchema(WIDE_BENDS));

    select(store, ['e_1']);
    expect(handleElements()).toHaveLength(2);
    expect(ghostElements()).toHaveLength(5);
    // The leg between the two handles has one, and none stands on a handle
    const places = ghostElements().map(placeOf);

    expect(places.some((place) => place.y === 80 && place.x > 300 && place.x < 396)).toBe(true);

    for (const wideBend of WIDE_BENDS) {
      expect(places).not.toContainEqual(wideBend);
    }
  });

  it('adds a bend at its place by a click, as one history entry, and the edge stays selected', async () => {
    const store = mount(wideSchema());

    select(store, ['e_1']);
    const place = placeOf(ghostElements()[0]!);

    fireEvent.click(ghostElements()[0]!);
    // The click waits for a second one, which would make it a double click on the line
    expect(bends(store)).toEqual([]);
    await waitFor(() => expect(bends(store)).toEqual([place]));
    expect(handleElements()).toHaveLength(1);
    expect(store.getState().selection.edges).toEqual(['e_1']);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual([]);
    expect(store.getState().canUndo).toBe(false);
  });

  it('puts the bend between the bends it lies between, and the line keeps its shape', async () => {
    const store = mount(wideSchema(WIDE_BENDS));

    select(store, ['e_1']);
    const before = linePath().getAttribute('d');
    const between = ghostElements().find((element) => {
      const point = placeOf(element);

      return point.y === 80 && point.x > 300 && point.x < 396;
    })!;
    const place = placeOf(between);

    fireEvent.click(between);
    await waitFor(() => expect(bends(store)).toEqual([WIDE_BENDS[0], place, WIDE_BENDS[1]]));
    expect(linePath().getAttribute('d')).toBe(before);
  });

  it('adds one bend, where the click fell, by a double click on a ghost, as on the line', async () => {
    const store = mount(wideSchema());

    select(store, ['e_1']);
    const ghost = ghostElements()[0]!;
    const { x } = placeOf(ghost);

    // What the browser sends for a double click: two clicks, then the double click
    fireEvent.click(ghost, { detail: 1, ...toClientPoint({ x, y: 32 }) });
    fireEvent.click(ghost, { detail: 2, ...toClientPoint({ x, y: 32 }) });
    fireEvent.doubleClick(ghost, { detail: 2, ...toClientPoint({ x: x + 1, y: 32 }) });
    expect(bends(store)).toEqual([{ x: snapToGrid(x + 1), y: 32 }]);
    await new Promise((resolve) => setTimeout(resolve, GHOST_CLICK_DELAY + 50));
    expect(bends(store)).toHaveLength(1);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual([]);
  });

  it('draws the handles after the ghosts, so that a handle over the area of a ghost is the one hit', () => {
    const store = mount(wideSchema(WIDE_BENDS));

    select(store, ['e_1']);
    const order = [...document.querySelectorAll('[data-testid^=canvas-waypoint]')].map((element) =>
      element.getAttribute('data-testid'),
    );

    expect(order).toEqual([
      ...ghostElements().map(() => 'canvas-waypoint-ghost'),
      'canvas-waypoint',
      'canvas-waypoint',
    ]);
  });

  it('leaves out a ghost that would lie in the area of a handle', () => {
    const store = mount(wideSchema([{ x: 336, y: 32 }]));

    select(store, ['e_1']);

    for (const ghost of ghostElements()) {
      const point = placeOf(ghost);

      expect(Math.hypot(point.x - 336, point.y - 32)).toBeGreaterThanOrEqual(HANDLE_SIZE);
    }
  });

  it('keeps Tab on the handles: a ghost is no stop', async () => {
    const store = mount(wideSchema(WIDE_BENDS));

    select(store, ['e_1']);

    for (const ghost of ghostElements()) {
      expect(ghost.getAttribute('tabindex')).toBeNull();
    }

    const user = userEvent.setup();

    act(() => edgeElement().focus());
    await user.tab();
    expect(document.activeElement).toBe(handleAt(0));
    await user.tab();
    expect(document.activeElement).toBe(handleAt(1));
  });

  it('adds one bend by a double click on the name, and the line is drawn as it was', () => {
    const store = mount(wideSchema());
    const before = linePath().getAttribute('d');

    fireEvent.doubleClick(labelElement(), toClientPoint({ x: 332, y: 32 }));
    expect(bends(store)).toEqual([{ x: 336, y: 32 }]);
    // The library writes `M190 32L474 32`, `orthogonalPath` `M 190 32 L 474 32`: one line
    expect(linePath().getAttribute('d')?.replace(/\s/g, '')).toBe(before?.replace(/\s/g, ''));
    act(() => store.getState().undo());
    expect(bends(store)).toEqual([]);
  });

  it('adds no bend by a double click on the name with handles={false}', () => {
    const store = mount(wideSchema(), { shouldShowHandles: false });

    fireEvent.doubleClick(labelElement(), toClientPoint({ x: 332, y: 32 }));
    expect(bends(store)).toEqual([]);
  });
});

describe('Canvas bend handles: other buttons in the middle of a drag', () => {
  const renderer = () => document.querySelector('.react-flow__renderer') as HTMLElement;

  /**
   * Which buttons' `mousedown` gets to the element d3-zoom pans from. Stopped there, so that the
   * pan itself does not start: jsdom cannot run it.
   */
  function pansAsked(): number[] {
    const seen: number[] = [];

    renderer().addEventListener(
      'mousedown',
      (event) => {
        seen.push(event.button);
        event.stopPropagation();
      },
      true,
    );

    return seen;
  }

  const move = (element: Element, point: Point, { buttons = 1, button = -1 } = {}) =>
    fireEvent.pointerMove(element, { pointerId: 1, button, buttons, ...toClientPoint(point) });

  /** `false` when the menu of the event was refused (`defaultPrevented`). */
  const menuAllowed = (element: Element) => fireEvent.contextMenu(element, { button: 2 });

  const timers = () => new Promise((resolve) => setTimeout(resolve));

  function start(): { store: EditorStore; handle: SVGGElement } {
    const store = mount();

    select(store, ['e_1']);
    const handle = handleAt(0);

    dragWithoutEnd(handle, { x: 120, y: 120 });

    return { store, handle };
  }

  it('takes a lost capture again and follows on, as often as it is lost', () => {
    const { store, handle } = start();
    const taken = vi.fn();

    handle.setPointerCapture = taken;
    handle.hasPointerCapture = () => true;

    for (const x of [240, 360]) {
      fireEvent.lostPointerCapture(handle, { pointerId: 1 });
      move(handle, { x, y: 240 });
      expect(bends(store)?.[0]).toEqual({ x, y: 240 });
    }

    expect(taken.mock.calls).toEqual([[1], [1]]);
  });

  const pane = () => document.querySelector('.react-flow__pane') as HTMLElement;

  it('follows the moves and ends at the release that go past the handle', () => {
    const { store } = start();

    move(pane(), { x: 360, y: 240 });
    expect(bends(store)?.[0]).toEqual({ x: 360, y: 240 });
    fireEvent.pointerUp(pane(), { pointerId: 1, button: 0 });
    move(pane(), { x: 480, y: 240 });
    expect(bends(store)?.[0]).toEqual({ x: 360, y: 240 });
  });

  it('puts no bend back when the one that was dragged is gone and the pointer moves over the sheet', () => {
    const { store } = start();

    act(() => {
      store.getState().dispatch({ type: 'setEdgeWaypoints', id: 'e_1', waypoints: [] });
    });

    move(pane(), { x: 360, y: 240 });
    expect(bends(store)).toEqual([]);
  });

  it.each([
    [
      'throws',
      () => {
        throw new DOMException('no such pointer', 'NotFoundError');
      },
    ],
    ['is silently not taken', () => {}],
  ])('ends when a lost capture cannot be taken again: the new capture %s', (_, capture) => {
    const errors = vi.spyOn(console, 'error');
    const store = mount();

    select(store, ['e_1']);
    const handle = handleAt(0);

    dragWithoutEnd(handle, { x: 504, y: -60 });
    const plain = linePath().getAttribute('d');

    handle.setPointerCapture = capture;
    handle.hasPointerCapture = () => false;
    fireEvent.lostPointerCapture(handle, { pointerId: 1 });
    expect(linePath().getAttribute('d')).not.toBe(plain);
    move(handle, { x: 400, y: 400 });
    expect(bends(store)).toEqual([{ x: 504, y: -60 }, BENDS[1]]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it.each([
    ['left', 1, true],
    ['nothing', 0, false],
    ['the secondary only', 2, false],
    ['the secondary and the middle', 6, false],
  ])('goes on only while the left button is down: a move with %s', (_, buttons, shouldGoOn) => {
    const { store, handle } = start();

    move(handle, { x: 240, y: 240 }, { buttons });
    expect(bends(store)?.[0]).toEqual(shouldGoOn ? { x: 240, y: 240 } : { x: 120, y: 120 });
    move(handle, { x: 360, y: 360 });
    expect(bends(store)?.[0]).toEqual(shouldGoOn ? { x: 360, y: 360 } : { x: 120, y: 120 });
  });

  it('sends one command per move of the pointer, and none for a button that goes down or up in place', () => {
    const store = createEditorStore(bentSchema());
    // Before the sheet is drawn: it takes `dispatch` from the store when it mounts
    const sent = vi.spyOn(store.getState(), 'dispatch');

    mountSheet(store);
    select(store, ['e_1']);
    const handle = handleAt(0);

    dragWithoutEnd(handle);

    for (let i = 1; i <= 10; i += 1) {
      const point = { x: 96 + 24 * i, y: 240 };
      let buttons = 1;

      if (i > 7) {
        buttons = 5;
      } else if (i > 3) {
        buttons = 3;
      }

      move(handle, point, { buttons });
      move(handle, point, { buttons: 3, button: 2 });
      move(handle, point, { buttons: 1, button: 2 });
    }

    expect(sent).toHaveBeenCalledTimes(10);
    expect(new Set(sent.mock.calls.map(([, options]) => options?.gesture)).size).toBe(1);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
    sent.mockRestore();
  });

  it('leaves a bend that is off the grid where it is when another button is pressed and released', () => {
    const schema = bentSchema();

    schema.layout.edges['e_1'] = { waypoints: [{ x: 100, y: 100 }, BENDS[1]!] };
    const store = mount(schema);

    select(store, ['e_1']);
    const handle = handleAt(0);
    const here = { x: 100, y: 100 };

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, buttons: 1, ...toClientPoint(here) });
    move(handle, here, { buttons: 3, button: 2 });
    move(handle, here, { buttons: 1, button: 2 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(bends(store)?.[0]).toEqual(here);
    expect(store.getState().canUndo).toBe(false);
  });

  it('keeps the middle button from the pan and the secondary from the menu, and the left one is left alone', () => {
    const { handle } = start();
    const pans = pansAsked();

    expect(fireEvent.mouseDown(handle, { button: 1, buttons: 5 })).toBe(false);
    expect(fireEvent.mouseDown(handle, { button: 2, buttons: 7 })).toBe(false);
    expect(menuAllowed(handle)).toBe(false);
    expect(fireEvent.mouseDown(handle, { button: 0, buttons: 1 })).toBe(true);
    expect(pans).toEqual([0]);
  });

  it('gives the buttons back when the drag is released', () => {
    const { handle } = start();

    fireEvent.pointerUp(handle, { pointerId: 1, button: 0 });
    const pans = pansAsked();

    expect(menuAllowed(handle)).toBe(true);
    fireEvent.mouseDown(handle, { button: 1, buttons: 4 });
    expect(pans).toEqual([1]);
  });

  it('holds a button pressed during the drag until it is up, past the end of the drag and into the menu of its release', async () => {
    const { handle } = start();
    const pans = pansAsked();

    move(handle, { x: 120, y: 120 }, { buttons: 3, button: 2 });
    move(handle, { x: 120, y: 120 }, { buttons: 2, button: 0 });
    move(handle, { x: 240, y: 240 }, { buttons: 2 });
    expect(menuAllowed(handle)).toBe(false);
    fireEvent.mouseDown(handle, { button: 1, buttons: 6 });
    expect(pans).toEqual([]);
    // Windows: the release, and only then the menu
    fireEvent.pointerUp(handle, { pointerId: 1, button: 2, buttons: 0 });
    expect(menuAllowed(handle)).toBe(false);
    await timers();
    expect(menuAllowed(handle)).toBe(true);
    fireEvent.mouseDown(handle, { button: 1, buttons: 4 });
    expect(pans).toEqual([1]);
  });

  it('gives the buttons back at the next first press when the release was never heard', () => {
    const { handle } = start();

    move(handle, { x: 120, y: 120 }, { buttons: 2, button: 0 });
    fireEvent.pointerDown(edgeElement(), { pointerId: 1, button: 2, buttons: 2 });
    expect(menuAllowed(handle)).toBe(true);
  });

  it('holds the buttons of a handle that is gone only as long as one of them is down', async () => {
    const { store, handle } = start();

    move(handle, { x: 120, y: 120 }, { buttons: 3, button: 2 });
    select(store, []);
    expect(menuAllowed(renderer())).toBe(false);
    fireEvent.pointerUp(renderer(), { pointerId: 1, button: 2, buttons: 0 });
    await timers();
    expect(menuAllowed(renderer())).toBe(true);
  });

  it('gives the buttons back at once when the handle goes away and no other button is down', () => {
    const { store } = start();

    select(store, []);
    expect(menuAllowed(renderer())).toBe(true);
  });

  it('takes its listeners off the sheet that goes away with a button still down', () => {
    const { handle } = start();
    const sheet = screen.getByTestId('canvas');

    move(handle, { x: 120, y: 120 }, { buttons: 3, button: 2 });
    expect(menuAllowed(sheet)).toBe(false);
    cleanup();
    expect(menuAllowed(sheet)).toBe(true);
  });

  it('holds nothing for a finger: its long press stays what it is', () => {
    const store = mount();

    select(store, ['e_1']);
    fireEvent.pointerDown(handleAt(0), {
      pointerId: 1,
      pointerType: 'touch',
      button: 0,
      buttons: 1,
      ...toClientPoint(BENDS[0]!),
    });
    expect(menuAllowed(handleAt(0))).toBe(true);
  });
});

describe('Canvas bend handles: the bends changed by someone else in the middle of a drag', () => {
  const move = (element: Element, point: { x: number; y: number }) =>
    fireEvent.pointerMove(element, {
      pointerId: 1,
      button: -1,
      buttons: 1,
      ...toClientPoint(point),
    });
  const setBends = (store: EditorStore, waypoints: { x: number; y: number }[]) =>
    act(() => {
      store.getState().dispatch({ type: 'setEdgeWaypoints', id: 'e_1', waypoints });
    });

  /** The first bend is held and has been moved to 120,120. */
  function start(): { store: EditorStore; handle: SVGGElement } {
    const store = mount();

    select(store, ['e_1']);
    const handle = handleAt(0);

    dragWithoutEnd(handle, { x: 120, y: 120 });

    return { store, handle };
  }

  it('ends when another bend is removed: the next moves do not put it back, and each is undone by itself', async () => {
    const { store, handle } = start();

    act(() => handleAt(1).focus());
    await userEvent.keyboard('{Delete}');
    move(handle, { x: 240, y: 240 });
    move(handle, { x: 360, y: 240 });
    expect(bends(store)).toEqual([{ x: 120, y: 120 }]);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual([{ x: 120, y: 120 }, BENDS[1]]);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canUndo).toBe(false);
  });

  it('ends at a change of values that is taken back before the pointer moves again: redo stays', () => {
    const { store, handle } = start();

    setBends(store, [{ x: 120, y: 120 }]);
    act(() => store.getState().undo());
    move(handle, { x: 240, y: 240 });
    expect(bends(store)).toEqual([{ x: 120, y: 120 }, BENDS[1]]);
    act(() => store.getState().redo());
    expect(bends(store)).toEqual([{ x: 120, y: 120 }]);
  });

  it('ends at an undo made before its first move: it is compared with the bends of the press', () => {
    const store = mount();

    select(store, ['e_1']);
    setBends(store, [{ x: 144, y: 144 }, BENDS[1]!]);
    const handle = handleAt(0);

    dragWithoutEnd(handle);
    act(() => store.getState().undo());
    move(handle, { x: 240, y: 240 });
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canRedo).toBe(true);
  });

  it('ends at an undo back to a place the drag has been through: only what is not shown yet is its own', () => {
    const store = mount();

    select(store, ['e_1']);
    const handle = handleAt(0);

    dragWithoutEnd(handle, { x: 120, y: 120 }, BENDS[0]!, { x: 240, y: 240 });
    act(() => store.getState().undo());
    move(handle, { x: 360, y: 360 });
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canRedo).toBe(true);
  });

  it('ends at an undo after there, start and there again came before one redraw', () => {
    const { store, handle } = start();

    act(() => {
      move(handle, BENDS[0]!);
      move(handle, { x: 120, y: 120 });
    });

    act(() => store.getState().undo());
    move(handle, { x: 360, y: 360 });
    expect(bends(store)).toEqual(BENDS);
    expect(store.getState().canRedo).toBe(true);
  });

  it('takes the shown place for the last of the equal moves: an earlier one is not its own later', () => {
    const { store, handle } = start();

    act(() => {
      for (const x of [240, 252, 240]) {
        move(handle, { x, y: 240 });
      }
    });

    setBends(store, [{ x: 252, y: 240 }, BENDS[1]!]);
    move(handle, { x: 360, y: 360 });
    expect(bends(store)).toEqual([{ x: 252, y: 240 }, BENDS[1]]);
  });

  it('draws the line as usual at once', () => {
    const store = mount();

    select(store, ['e_1']);
    const handle = handleAt(0);

    dragWithoutEnd(handle, { x: 504, y: -60 });
    setBends(store, [{ x: 504, y: -60 }]);
    const drawn = linePath().getAttribute('d');

    act(() => store.getState().undo());
    act(() => store.getState().redo());
    // The same bends, drawn by a sheet no drag has touched
    cleanup();
    const still = mount(store.getState().schema);

    select(still, ['e_1']);
    expect(drawn).toBe(linePath().getAttribute('d'));
  });

  it('goes on through several moves before a redraw, and takes none of them for someone else', () => {
    const { store, handle } = start();

    act(() => {
      for (const x of [240, 252, 264]) {
        move(handle, { x, y: 240 });
      }
    });

    move(handle, { x: 360, y: 360 });
    expect(bends(store)).toEqual([{ x: 360, y: 360 }, BENDS[1]]);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
  });

  it('goes on after a move the store has refused', () => {
    const { store, handle } = start();
    const { dispatch } = store.getState();
    const error = new ModelError('not_found', 'refused once');

    act(() => store.setState({ dispatch: () => ({ ok: false, error }) }));
    move(handle, { x: 240, y: 240 });
    act(() => store.setState({ dispatch }));
    move(handle, { x: 360, y: 360 });
    expect(bends(store)).toEqual([{ x: 360, y: 360 }, BENDS[1]]);
  });
});

interface Press {
  pointerType: string;
  button?: number;
}

describe('Canvas bend handles: another pointer is pressed', () => {
  const pane = () => document.querySelector('.react-flow__pane') as HTMLElement;
  const menuAllowed = () => fireEvent.contextMenu(pane(), { button: 2 });
  const move = (element: Element, point: { x: number; y: number }, pointerId = 1) =>
    fireEvent.pointerMove(element, { pointerId, button: -1, buttons: 1, ...toClientPoint(point) });
  const press = (element: Element, pointerId: number, { pointerType, button = 0 }: Press) =>
    fireEvent.pointerDown(element, {
      pointerId,
      pointerType,
      button,
      buttons: 1,
      ...toClientPoint(BENDS[0]!),
    });

  /** A pen holds the first bend with its side button down and has moved it to 120,120. */
  function start(): { store: EditorStore; handle: SVGGElement } {
    const store = mount();

    select(store, ['e_1']);
    const handle = handleAt(0);

    fireEvent.pointerDown(handle, {
      pointerId: 7,
      pointerType: 'pen',
      button: 0,
      buttons: 3,
      ...toClientPoint(BENDS[0]!),
    });
    fireEvent.pointerMove(handle, {
      pointerId: 7,
      buttons: 3,
      ...toClientPoint({ x: 120, y: 120 }),
    });

    return { store, handle };
  }

  it.each(['mouse', 'pen', 'touch'])(
    'gives the menu back to the first %s press after the release of the side button was lost',
    (pointerType) => {
      const { handle } = start();

      fireEvent.pointerUp(handle, { pointerId: 7, button: 0, buttons: 2 });
      expect(menuAllowed()).toBe(false);
      press(pane(), 8, { pointerType, button: 2 });
      expect(menuAllowed()).toBe(true);
    },
  );

  it.each(['mouse', 'pen'])(
    'ends at a press of a %s with another number when no release of the pen came at all',
    (pointerType) => {
      const { store, handle } = start();

      press(pane(), 8, { pointerType, button: 2 });
      expect(menuAllowed()).toBe(true);
      move(handle, { x: 360, y: 240 }, 7);
      expect(bends(store)).toEqual([{ x: 120, y: 120 }, BENDS[1]]);
      act(() => store.getState().undo());
      expect(bends(store)).toEqual(BENDS);
      expect(store.getState().canUndo).toBe(false);
    },
  );

  it('goes on, and keeps the menu off, when a finger comes down on the sheet', () => {
    const { store, handle } = start();

    press(pane(), 8, { pointerType: 'touch' });
    expect(menuAllowed()).toBe(false);
    move(handle, { x: 360, y: 240 }, 7);
    expect(bends(store)?.[0]).toEqual({ x: 360, y: 240 });
  });

  it.each(['mouse', 'touch'])(
    'ends before the drag of a second bend by a %s starts, and the line is not left plain',
    (pointerType) => {
      const store = mount();

      select(store, ['e_1']);
      const first = handleAt(0);

      dragWithoutEnd(first, { x: 504, y: -60 });
      const plain = linePath().getAttribute('d');

      press(handleAt(1), 8, { pointerType });
      expect(linePath().getAttribute('d')).not.toBe(plain);
      fireEvent.pointerUp(handleAt(1), { pointerId: 8 });
      move(first, { x: 400, y: 400 });
      expect(bends(store)).toEqual([{ x: 504, y: -60 }, BENDS[1]]);
    },
  );
});

describe('bends and the limit of the sheet', () => {
  function atLimit(): SchemaFile {
    const schema = bentSchema();

    schema.layout.edges = { e_1: { waypoints: [{ x: 7992, y: 72 }] } };

    return schema;
  }

  it('a key at the limit sends nothing', () => {
    const store = mount(atLimit());

    select(store, ['e_1']);
    const before = store.getState().schema;

    fireEvent.keyDown(handleAt(0), { key: 'ArrowRight', shiftKey: true });
    expect(store.getState().schema).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('a drag past the limit stops the bend at it and goes on from the pointer on the way back', () => {
    const schema = bentSchema();

    schema.layout.edges = { e_1: { waypoints: [{ x: 192, y: 72 }] } };
    const store = mount(schema);

    select(store, ['e_1']);
    const element = handleAt(0);

    fireEvent.pointerDown(element, {
      pointerId: 1,
      button: 0,
      buttons: 1,
      ...toClientPoint({ x: 192, y: 72 }),
    });
    const to = (point: { x: number; y: number }) =>
      fireEvent.pointerMove(element, { pointerId: 1, buttons: 1, ...toClientPoint(point) });

    to({ x: 10800, y: -9000 });
    expect(bends(store)).toEqual([{ x: 7992, y: -7992 }]);
    to({ x: 12000, y: -9600 });
    expect(bends(store)).toEqual([{ x: 7992, y: -7992 }]);
    to({ x: 240, y: 72 });
    expect(bends(store)).toEqual([{ x: 240, y: 72 }]);
    fireEvent.pointerUp(element, { pointerId: 1 });
  });
});

// The count of nodes beyond the sheet limit waits while the canvas says a drag is on.
describe('Canvas bend handles: a drag that is on is told', () => {
  const start = () => {
    const store = mount();

    select(store, ['e_1']);
    fireEvent.pointerDown(handleAt(0), {
      pointerId: 1,
      button: 0,
      buttons: 1,
      ...toClientPoint(BENDS[0]!),
    });
    expect(isBendDragged()).toBe(false);
    fireEvent.pointerMove(handleAt(0), {
      pointerId: 1,
      buttons: 1,
      ...toClientPoint({ x: 300, y: 300 }),
    });
    expect(isBendDragged()).toBe(true);

    return store;
  };

  it.each([
    ['the release', () => fireEvent.pointerUp(handleAt(0), { pointerId: 1 })],
    ['a cancel', () => fireEvent.pointerCancel(handleAt(0), { pointerId: 1 })],
    ['the handles going away', (store: EditorStore) => select(store, [])],
    ['undo', (store: EditorStore) => act(() => store.getState().undo())],
    ['the sheet going away', () => cleanup()],
  ])('until %s', (_, finish) => {
    const store = start();

    finish(store);
    expect(isBendDragged()).toBe(false);
  });
});
