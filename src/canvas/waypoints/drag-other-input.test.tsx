import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore } from '@/editor';
import { mountSheet, toClientPoint } from '@/canvas/testing/fixtures-dom';
import { prepareSheet } from '@/canvas/testing/mounted-canvas';
import {
  BENDS,
  bentSchema,
  mount,
  select,
  bends,
  handleAt,
  edgeElement,
  linePath,
  dragWithoutEnd,
} from './testing/bent-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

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
