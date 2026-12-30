import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor';
import { setLanguage } from '@/i18n';
import { ModelError } from '@/model/ops';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { mountSheet, toClientPoint } from '@/canvas/testing/fixtures-dom';
import { SNAP_STEP, WAYPOINT_LARGE_STEP } from '@/canvas/metrics';
import {
  BENDS,
  bentSchema,
  mount,
  select,
  bends,
  handleElements,
  handleAt,
  edgeElement,
  linePath,
  dragTo,
} from '@/canvas/waypoints/testing/bent-canvas';
import { prepareSheet } from '@/canvas/testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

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
