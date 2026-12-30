import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { SHEET_HEIGHT, SHEET_WIDTH, toClientPoint } from '@/canvas/testing/fixtures-dom';
import { HANDLE_SIZE, SNAP_STEP, snapToGrid } from '@/canvas/metrics';
import { prepareSheet } from '@/canvas/testing/mounted-canvas';
import { GHOST_CLICK_DELAY } from './waypoint-ghosts';
import {
  mount,
  select,
  bends,
  handleElements,
  handleAt,
  edgeElement,
  linePath,
} from './testing/bent-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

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
