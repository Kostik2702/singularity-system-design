import { act, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ModelError } from '@/model/ops';
import { toClientPoint } from '@/canvas/testing/fixtures-dom';
import { prepareSheet } from '@/canvas/testing/mounted-canvas';
import { isBendDragged } from './bend-drag';
import {
  BENDS,
  bentSchema,
  mount,
  select,
  bends,
  handleAt,
  linePath,
  dragTo,
  dragWithoutEnd,
} from './testing/bent-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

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

  it('a bend dragged beyond the target node does not take the line through it: the arrow still points into the node', () => {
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
