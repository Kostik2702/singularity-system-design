import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider, type EditorStore } from '../editor';
import { initI18n, setLanguage } from '../i18n';
import type { SchemaFile } from '../model';
import { ModelError } from '../model/ops';
import { Canvas } from './canvas';
import { sampleSchema } from './fixtures';
import { SNAP_STEP, WAYPOINT_LARGE_STEP } from './metrics';

const SHEET_WIDTH = 1000;
const SHEET_HEIGHT = 800;

beforeAll(() => {
  initI18n('en');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, SHEET_WIDTH, SHEET_HEIGHT),
  );
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => SHEET_WIDTH },
    offsetHeight: { configurable: true, get: () => SHEET_HEIGHT },
  });
  Object.defineProperty(SVGElement.prototype, 'getBBox', {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 40, height: 12 }),
  });
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
      constructor(public transform?: string) {}
    },
  );
});

afterEach(cleanup);

const BENDS = [
  { x: 192, y: 72 },
  { x: 216, y: 72 },
];

/** `e_1` with two bends, so that it has handles to show. */
function bentSchema(): SchemaFile {
  const schema = sampleSchema();
  schema.layout.edges['e_1'] = { waypoints: BENDS.map((p) => ({ ...p })) };
  return schema;
}

function mount(
  schema: SchemaFile = bentSchema(),
  props: { handles?: boolean; onCommandRejected?: (error: unknown) => void } = {},
): EditorStore {
  const store = createEditorStore(schema);
  render(
    <EditorProvider store={store}>
      <Canvas {...props} />
    </EditorProvider>,
  );
  return store;
}

const select = (store: EditorStore, edges: string[]) =>
  act(() => store.getState().select({ nodes: [], edges }));
const bends = (store: EditorStore) => store.getState().schema.layout.edges['e_1']?.waypoints;
const handleEls = () => screen.queryAllByTestId('canvas-waypoint');
const handleAt = (index: number) => handleEls()[index] as unknown as SVGGElement;
const edgeEl = () => screen.getByTestId('canvas-edge');
const linePath = () => edgeEl().querySelector('path.react-flow__edge-path') as SVGPathElement;

/** Where a point of the sheet is on the screen, whatever the view has been fitted to. */
function client(p: { x: number; y: number }) {
  const [x = 0, y = 0, zoom = 1] = (
    document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
  )
    .split(',')
    .map(Number);
  return { clientX: p.x * zoom + x, clientY: p.y * zoom + y };
}

function dragTo(el: Element, ...points: { x: number; y: number }[]) {
  fireEvent.pointerDown(el, { pointerId: 1, button: 0, buttons: 1, ...client(BENDS[0]!) });
  for (const p of points) fireEvent.pointerMove(el, { pointerId: 1, buttons: 1, ...client(p) });
  fireEvent.pointerUp(el, { pointerId: 1 });
}

/** A drag that is not finished: the button goes down and the pointer moves, but no pointerup comes. */
function dragWithoutEnd(el: Element, ...points: { x: number; y: number }[]) {
  fireEvent.pointerDown(el, { pointerId: 1, button: 0, buttons: 1, ...client(BENDS[0]!) });
  for (const p of points) fireEvent.pointerMove(el, { pointerId: 1, buttons: 1, ...client(p) });
}

/** Every straight run of the drawn path, and both halves of each rounded corner, is horizontal or vertical. */
function expectRightAngled(d: string) {
  let prev: { x: number; y: number } | null = null;
  let runs = 0;
  for (const m of d.matchAll(/([MLQ])((?: -?[\d.]+)+)/g)) {
    const n = (m[2] ?? '').trim().split(' ').map(Number);
    const points = [];
    for (let i = 0; i < n.length; i += 2) points.push({ x: n[i] ?? 0, y: n[i + 1] ?? 0 });
    for (const p of points) {
      if (prev !== null) {
        expect(
          prev.x === p.x || prev.y === p.y,
          `${d}: ${JSON.stringify(prev)} -> ${JSON.stringify(p)}`,
        ).toBe(true);
        runs++;
      }
      prev = p;
    }
  }
  expect(runs).toBeGreaterThan(2);
}

describe('Canvas bend handles: who has them', () => {
  it('shows none on an edge that is not selected', () => {
    mount();
    expect(handleEls()).toHaveLength(0);
  });

  it('shows one per bend on the selected edge, at the bend, and takes them away with the selection', () => {
    const store = mount();
    select(store, ['e_1']);
    expect(handleEls()).toHaveLength(2);
    expect(handleEls().map((el) => el.getAttribute('transform'))).toEqual([
      'translate(192 72)',
      'translate(216 72)',
    ]);
    expect(handleEls().map((el) => el.getAttribute('data-edge-id'))).toEqual(['e_1', 'e_1']);
    select(store, []);
    expect(handleEls()).toHaveLength(0);
  });

  it('shows none on a selected edge that has no bends', () => {
    const store = mount(sampleSchema());
    select(store, ['e_1']);
    expect(handleEls()).toHaveLength(0);
  });

  it('shows none with handles={false}, the way the picture of the sheet is drawn', () => {
    const store = mount(bentSchema(), { handles: false });
    select(store, ['e_1']);
    expect(handleEls()).toHaveLength(0);
    expect(edgeEl().getAttribute('data-selected')).toBe('true');
  });

  it('shows them after a click on the edge, and a click with the multi-select key on a handle keeps the edge selected', () => {
    const store = mount();
    fireEvent.click(edgeEl());
    expect(handleEls()).toHaveLength(2);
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
    // the corner of the line is at the bend (the curve of the rounded corner runs through it)
    expect(after).toContain('Q 96 96');
    expectRightAngled(after ?? '');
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
    fireEvent.pointerMove(handleAt(0), { pointerId: 1, ...client({ x: 100, y: 100 }) });
    dragTo(handleAt(0));
    fireEvent.pointerMove(handleAt(0), { pointerId: 1, ...client({ x: 100, y: 100 }) });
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
    let n = 0;
    while (store.getState().canUndo) {
      act(() => store.getState().undo());
      n += 1;
    }
    return n;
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
    fireEvent.pointerMove(handleAt(0), { pointerId: 1, buttons: 0, ...client({ x: 300, y: 300 }) });
    fireEvent.pointerMove(handleAt(0), { pointerId: 1, buttons: 1, ...client({ x: 400, y: 400 }) });
    expect(bends(store)).toEqual([{ x: 96, y: 96 }, BENDS[1]]);
  });

  it('is over when the handle loses the pointer capture', () => {
    const store = mount();
    select(store, ['e_1']);
    dragWithoutEnd(handleAt(0), { x: 100, y: 100 });
    fireEvent.lostPointerCapture(handleAt(0), { pointerId: 1 });
    fireEvent.pointerMove(handleAt(0), { pointerId: 1, buttons: 1, ...client({ x: 400, y: 400 }) });
    expect(bends(store)).toEqual([{ x: 96, y: 96 }, BENDS[1]]);
  });

  it('does not stick to what follows: a key press or the next drag is an entry of its own', () => {
    const store = mount();
    select(store, ['e_1']);
    dragWithoutEnd(handleAt(0), { x: 100, y: 100 }, { x: 120, y: 120 });
    // the next drag starts without the end of the first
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
    for (const spy of spies) spy.mockRestore();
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
    fireEvent.pointerMove(dead, { pointerId: 1, buttons: 1, ...client({ x: 400, y: 400 }) });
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
    // the first leg runs from the right side of n_ui (184,32) to the right side of n_ext's left side (240,32)
    fireEvent.doubleClick(linePath(), client({ x: 205, y: 32 }));
    expect(bends(store)).toEqual([{ x: 204, y: 32 }]);
    expect(store.getState().canUndo).toBe(true);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual([]);
    expect(store.getState().canUndo).toBe(false);
  });

  it('puts the new bend between the bends it lies between, and the line keeps its shape', () => {
    const store = mount();
    const before = linePath().getAttribute('d');
    // on the straight stretch between the two bends
    fireEvent.doubleClick(linePath(), client({ x: 205, y: 75 }));
    expect(bends(store)).toEqual([BENDS[0], { x: 204, y: 72 }, BENDS[1]]);
    expect(linePath().getAttribute('d')).toBe(before);
  });

  it('shows the handles of the edge that has got its first bend', () => {
    const store = mount(sampleSchema());
    fireEvent.click(edgeEl());
    expect(handleEls()).toHaveLength(0);
    fireEvent.doubleClick(linePath(), client({ x: 205, y: 32 }));
    expect(handleEls()).toHaveLength(1);
    expect(store.getState().selection.edges).toEqual(['e_1']);
  });

  it('adds no bend with handles={false}', () => {
    const store = mount(sampleSchema(), { handles: false });
    fireEvent.doubleClick(linePath(), client({ x: 205, y: 32 }));
    expect(bends(store)).toEqual([]);
  });

  it('removes a bend by a double click on its handle, and adds none', () => {
    const store = mount();
    select(store, ['e_1']);
    fireEvent.doubleClick(handleAt(0));
    expect(bends(store)).toEqual([BENDS[1]]);
    expect(handleEls()).toHaveLength(1);
    expect(store.getState().schema.edges).toHaveLength(1);
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
  });
});

describe('Canvas bend handles: the keyboard', () => {
  it('lets Tab go through the handles of the selected edge, one after the other', async () => {
    const store = mount();
    select(store, ['e_1']);
    edgeEl().focus();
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
    expect(handleEls().map((el) => el.getAttribute('aria-label'))).toEqual([
      'Bend 1 of 2',
      'Bend 2 of 2',
    ]);
    expect(handleAt(0).getAttribute('role')).toBe('button');
    await act(() => setLanguage('ru'));
    expect(handleEls().map((el) => el.getAttribute('aria-label'))).toEqual([
      'Излом 1 из 2',
      'Излом 2 из 2',
    ]);
    await act(() => setLanguage('uk'));
    expect(handleEls().map((el) => el.getAttribute('aria-label'))).toEqual([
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
    // an arrow press is a command of its own: one undo takes back one press
    act(() => store.getState().undo());
    expect(bends(store)).toEqual(BENDS);
  });

  it('makes each arrow press its own history entry', async () => {
    const store = mount();
    select(store, ['e_1']);
    act(() => handleAt(0).focus());
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(bends(store)?.[0]).toEqual({ x: 192 + 2 * SNAP_STEP, y: 72 });
    act(() => store.getState().undo());
    expect(bends(store)?.[0]).toEqual({ x: 192 + SNAP_STEP, y: 72 });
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
      // give a delete of the edge, if it were queued, the time React Flow takes for it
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
    expect(document.activeElement).toBe(edgeEl());
    expect(store.getState().schema.edges).toHaveLength(1);
  });

  it('still removes the edge by Delete when the edge itself has the focus', async () => {
    const store = mount();
    select(store, ['e_1']);
    act(() => edgeEl().focus());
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
    expect(store.getState().schema.nodes.map((n) => n.id)).toEqual([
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
