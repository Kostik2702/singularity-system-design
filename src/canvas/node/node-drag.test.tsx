import { act, cleanup, createEvent, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore } from '@/editor';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { SNAP_STEP } from '@/canvas/metrics';
import { mount, nodeElement, prepareSheet } from '@/canvas/testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

describe('Canvas drag', () => {
  // `d3-drag` reads `event.view` and listens on it for the rest of the gesture; `jsdom` refuses to
  // build a `MouseEvent` whose `view` comes from the test realm, so the property is set afterwards
  function mouse(target: Element, type: 'mouseDown' | 'mouseMove' | 'mouseUp', { x, y }: Point) {
    const event = createEvent[type](target, { clientX: x, clientY: y, button: 0 });

    Object.defineProperty(event, 'view', { value: window });
    fireEvent(target, event);
  }

  // The pointer stays over the dragged node, events bubble up to the window d3-drag listens on
  const press = (element: Element, x: number, y: number) => mouse(element, 'mouseDown', { x, y });
  const move = (element: Element, x: number, y: number) => mouse(element, 'mouseMove', { x, y });
  const release = (element: Element, x: number, y: number) => mouse(element, 'mouseUp', { x, y });

  /**
   * React Flow fits the view on the first update of the nodes after they were initialised (jsdom
   * has no resize observer to trigger it earlier); a drag started before that would jump with the
   * viewport. Selecting a node is such an update.
   */
  async function viewFitted(store: EditorStore, selected: string[]) {
    act(() => store.getState().select({ nodes: selected, edges: [] }));

    await waitFor(() => {
      const viewport = document.querySelector('.react-flow__viewport') as HTMLElement;

      expect(viewport.style.transform).not.toBe('translate(0px) scale(1)');
    });
  }

  /** Counts how many times the document (not the selection) changed. */
  function countDocumentChanges(store: EditorStore) {
    const counter = { value: 0 };

    store.subscribe((state, previous) => {
      if (state.schema !== previous.schema) {
        counter.value++;
      }
    });

    return counter;
  }

  it('keeps the document untouched during the drag and changes it once on release', async () => {
    const store = mount();
    const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

    await viewFitted(store, ['n_ui']);
    const changes = countDocumentChanges(store);

    press(wrapper, 400, 300);
    move(wrapper, 430, 320);
    move(wrapper, 470, 360);
    move(wrapper, 500, 400);
    expect(wrapper.style.transform).not.toBe('translate(0px)');
    expect(changes.value).toBe(0);
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 0, y: 0 });

    release(wrapper, 500, 400);
    expect(changes.value).toBe(1);
    const moved = store.getState().schema.layout.nodes['n_ui'];

    expect(moved?.x).toBeGreaterThan(0);
    expect(moved?.y).toBeGreaterThan(0);
    expect((moved?.x ?? 1) % SNAP_STEP).toBe(0);
    expect((moved?.y ?? 1) % SNAP_STEP).toBe(0);
    // One history entry: a single undo takes the whole drag back
    act(() => store.getState().undo());
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 0, y: 0 });
    expect(store.getState().canUndo).toBe(false);
  });

  it('moves every selected node with one command', async () => {
    const store = mount();
    const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

    await viewFitted(store, ['n_ui', 'n_ext']);
    const changes = countDocumentChanges(store);

    press(wrapper, 400, 300);
    move(wrapper, 430, 320);
    move(wrapper, 500, 400);
    release(wrapper, 500, 400);

    const { nodes } = store.getState().schema.layout;

    expect(changes.value).toBe(1);
    expect(nodes['n_ui']).not.toEqual({ x: 0, y: 0 });
    expect(nodes['n_ext']).not.toEqual({ x: 240, y: 0 });
    expect(nodes['n_note']).toEqual({ x: 0, y: 120 });
    act(() => store.getState().undo());
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 0, y: 0 });
    expect(store.getState().schema.layout.nodes['n_ext']).toEqual({ x: 240, y: 0 });
    expect(store.getState().canUndo).toBe(false);
  });

  it('sends nothing when the node is released where it was', async () => {
    const store = mount();
    const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

    await viewFitted(store, ['n_ui']);
    press(wrapper, 400, 300);
    // React Flow measures the drag from the first move, so the start point is (430, 320)
    move(wrapper, 430, 320);
    move(wrapper, 490, 380);
    move(wrapper, 430, 320);
    release(wrapper, 430, 320);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 0, y: 0 });
  });

  describe('arrow keys', () => {
    const arrow = (element: Element, key: string, repeat = false) =>
      fireEvent.keyDown(element, { key, repeat });
    const place = (store: EditorStore) => store.getState().schema.layout.nodes['n_ui'];
    /** One mouse drag of the node by (60, 60) screen px; the pointer is where the node is. */
    const dragOnce = (wrapper: Element) => {
      press(wrapper, 400, 300);
      move(wrapper, 430, 320);
      move(wrapper, 490, 380);
      release(wrapper, 490, 380);
    };

    /** Undoes to the bottom; the x of the node after each step. */
    const undoAll = (store: EditorStore) => {
      const steps: (number | undefined)[] = [];

      while (store.getState().canUndo) {
        act(() => store.getState().undo());
        steps.push(place(store)?.x);
      }

      return steps;
    };

    it('turns back at once at the limit of the sheet: the press after one that moved nothing', async () => {
      const schema = sampleSchema();

      schema.layout.nodes['n_ui'] = { x: 7992, y: 0 };
      const store = mount(createEditorStore(schema));
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);
      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');
      expect(place(store)).toEqual({ x: 7992, y: 0 });
      expect(store.getState().canUndo).toBe(false);
      arrow(wrapper, 'ArrowLeft');
      expect(place(store)).toEqual({ x: 7992 - SNAP_STEP, y: 0 });
    });

    it('moves the selected node by one grid step a press, as one history entry for five presses', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);

      for (let i = 0; i < 5; i++) {
        arrow(wrapper, 'ArrowRight');
      }

      expect(place(store)).toEqual({ x: 5 * SNAP_STEP, y: 0 });
      expect(store.getState().selection.nodes).toEqual(['n_ui']);

      act(() => store.getState().undo());
      expect(place(store)).toEqual({ x: 0, y: 0 });
      expect(store.getState().canUndo).toBe(false);
      act(() => store.getState().redo());
      expect(place(store)).toEqual({ x: 5 * SNAP_STEP, y: 0 });
      expect(store.getState().canRedo).toBe(false);
    });

    it('keeps a held key, many repeats, in one entry', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);

      for (let i = 0; i < 40; i++) {
        arrow(wrapper, 'ArrowDown', i > 0);
      }

      expect(place(store)).toEqual({ x: 0, y: 40 * SNAP_STEP });
      act(() => store.getState().undo());
      expect(place(store)).toEqual({ x: 0, y: 0 });
      expect(store.getState().canUndo).toBe(false);
    });

    it('moves every selected node, and one undo takes all of them back', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui', 'n_ext']);
      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');
      const { nodes } = store.getState().schema.layout;

      expect(nodes['n_ui']).toEqual({ x: 2 * SNAP_STEP, y: 0 });
      expect(nodes['n_ext']).toEqual({ x: 240 + 2 * SNAP_STEP, y: 0 });
      act(() => store.getState().undo());
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().schema.layout.nodes['n_ext']).toEqual({ x: 240, y: 0 });
    });

    it('starts a new entry for another set of selected nodes', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);
      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');
      act(() => store.getState().select({ nodes: ['n_ui', 'n_ext'], edges: [] }));
      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');
      expect(place(store)?.x).toBe(4 * SNAP_STEP);
      expect(undoAll(store)).toEqual([2 * SNAP_STEP, 0]);
    });

    it('moves by the same step as before, to the grid', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);
      arrow(wrapper, 'ArrowLeft');
      arrow(wrapper, 'ArrowUp');
      expect(place(store)).toEqual({ x: -SNAP_STEP, y: -SNAP_STEP });
    });

    it('two mouse drags in a row are two entries', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);
      dragOnce(wrapper);
      const first = place(store)?.x as number;

      expect(first).toBeGreaterThan(0);
      dragOnce(wrapper);
      expect(place(store)?.x).toBeGreaterThan(first);
      expect(undoAll(store)).toEqual([first, 0]);
    });

    it('presses, a drag, presses: three entries', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);
      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');
      dragOnce(wrapper);
      const dragged = place(store)?.x as number;

      expect(dragged).not.toBe(2 * SNAP_STEP);
      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');
      expect(place(store)?.x).toBe(dragged + 2 * SNAP_STEP);
      expect(undoAll(store)).toEqual([dragged, 2 * SNAP_STEP, 0]);
    });

    it('presses, another command, presses: the other command is not merged through', async () => {
      const store = mount();
      const wrapper = nodeElement('n_ui').parentElement as HTMLElement;

      await viewFitted(store, ['n_ui']);
      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');

      act(() => {
        store.getState().dispatch({ type: 'renameSchema', name: 'Renamed' });
      });

      arrow(wrapper, 'ArrowRight');
      arrow(wrapper, 'ArrowRight');
      expect(undoAll(store)).toEqual([2 * SNAP_STEP, 2 * SNAP_STEP, 0]);
      expect(store.getState().schema.name).toBe('Overview');
    });
  });
});
