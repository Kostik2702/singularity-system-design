import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider, type EditorStore } from '../editor';
import { initI18n } from '../i18n';
import { Canvas } from './canvas';
import { CanvasProvider, useCanvasApi } from './canvas-api';
import { sampleSchema } from './fixtures';
import { NODE_TYPE_MIME } from './handlers';
import { SNAP_STEP } from './metrics';

const SHEET_WIDTH = 1000;
const SHEET_HEIGHT = 800;

beforeAll(() => {
  initI18n('en');
  // jsdom has no layout engine; React Flow needs these to mount
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // a zero-sized container makes React Flow fit the view into nothing and auto-pan during a drag
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, SHEET_WIDTH, SHEET_HEIGHT),
  );
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => SHEET_WIDTH },
    offsetHeight: { configurable: true, get: () => SHEET_HEIGHT },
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

function mount(
  store: EditorStore = createEditorStore(sampleSchema()),
  props: ComponentProps<typeof Canvas> = {},
) {
  render(
    <EditorProvider store={store}>
      <input aria-label="outside" />
      <Canvas {...props} />
    </EditorProvider>,
  );
  return store;
}

const nodeEl = (id: string) =>
  screen
    .getAllByTestId('canvas-node')
    .find((el) => el.getAttribute('data-node-id') === id) as HTMLElement;

/** jsdom has no DragEvent, so the pointer coordinates are put on the event by hand. */
function drop(target: HTMLElement, value: string, clientX = 10, clientY = 10) {
  const event = createEvent.drop(target, { dataTransfer: dropData(value) });
  Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } });
  fireEvent(target, event);
}

function dropData(value: string) {
  return {
    getData: (type: string) => (type === NODE_TYPE_MIME ? value : ''),
    types: [NODE_TYPE_MIME],
  };
}

describe('Canvas test contract', () => {
  it('puts data-testid="canvas" on the sheet and one canvas-node per schema node', () => {
    mount();
    expect(screen.getByTestId('canvas')).toBeTruthy();
    const nodes = screen.getAllByTestId('canvas-node');
    expect(nodes.map((el) => el.getAttribute('data-node-id'))).toEqual([
      'n_ui',
      'n_ext',
      'n_note',
      'n_odd',
    ]);
    expect(nodes.map((el) => el.getAttribute('data-node-type'))).toEqual([
      'client',
      'external',
      'note',
      'teleporter',
    ]);
    expect(nodes.every((el) => el.getAttribute('data-selected') === 'false')).toBe(true);
  });

  it('labels the sheet for screen readers with the translated name', () => {
    mount();
    expect(screen.getByTestId('canvas').getAttribute('aria-label')).toBe('Diagram canvas');
  });

  it('draws the note without an icon and only external with a dashed border', () => {
    mount();
    expect(nodeEl('n_note').querySelector('svg')).toBeNull();
    expect(nodeEl('n_ui').querySelector('svg')).not.toBeNull();
    const dashed = screen
      .getAllByTestId('canvas-node')
      .filter((el) => el.className.includes('border-dashed'))
      .map((el) => el.getAttribute('data-node-id'));
    expect(dashed).toEqual(['n_ext']);
  });

  it('draws an unknown type as a generic node that shows the stored key', () => {
    mount();
    const odd = nodeEl('n_odd');
    expect(odd.textContent).toContain('Mystery');
    expect(odd.textContent).toContain('teleporter');
    expect(odd.querySelector('svg')).not.toBeNull();
  });

  it('does not fail on a schema that has edges', () => {
    const schema = sampleSchema();
    expect(schema.edges.length).toBeGreaterThan(0);
    mount(createEditorStore(schema));
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
  });
});

describe('Canvas selection', () => {
  it('shows the editor selection in data-selected', () => {
    const store = mount();
    act(() => store.getState().select({ nodes: ['n_ext', 'n_odd'], edges: [] }));
    expect(nodeEl('n_ext').getAttribute('data-selected')).toBe('true');
    expect(nodeEl('n_odd').getAttribute('data-selected')).toBe('true');
    expect(nodeEl('n_ui').getAttribute('data-selected')).toBe('false');
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(nodeEl('n_ext').getAttribute('data-selected')).toBe('false');
  });

  it('writes a click on a node into the editor selection', async () => {
    const store = mount();
    fireEvent.click(nodeEl('n_note'));
    expect(store.getState().selection.nodes).toEqual(['n_note']);
    expect(nodeEl('n_note').getAttribute('data-selected')).toBe('true');
    fireEvent.click(nodeEl('n_ui'));
    expect(store.getState().selection.nodes).toEqual(['n_ui']);
  });
});

describe('Canvas drag', () => {
  // d3-drag reads event.view and listens on it for the rest of the gesture; jsdom refuses to
  // build a MouseEvent whose `view` comes from the test realm, so the property is set afterwards
  function mouse(
    target: Element,
    type: 'mouseDown' | 'mouseMove' | 'mouseUp',
    x: number,
    y: number,
  ) {
    const event = createEvent[type](target, { clientX: x, clientY: y, button: 0 });
    Object.defineProperty(event, 'view', { value: window });
    fireEvent(target, event);
  }
  // the pointer stays over the dragged node, events bubble up to the window d3-drag listens on
  const press = (el: Element, x: number, y: number) => mouse(el, 'mouseDown', x, y);
  const move = (el: Element, x: number, y: number) => mouse(el, 'mouseMove', x, y);
  const release = (el: Element, x: number, y: number) => mouse(el, 'mouseUp', x, y);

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
      if (state.schema !== previous.schema) counter.value++;
    });
    return counter;
  }

  it('keeps the document untouched during the drag and changes it once on release', async () => {
    const store = mount();
    const wrapper = nodeEl('n_ui').parentElement as HTMLElement;
    await viewFitted(store, ['n_ui']);
    const changes = countDocumentChanges(store);

    press(wrapper, 400, 300);
    move(wrapper, 430, 320);
    move(wrapper, 470, 360);
    move(wrapper, 500, 400);
    // the node follows the pointer on the canvas ...
    expect(wrapper.style.transform).not.toBe('translate(0px)');
    // ... while the editor has seen nothing
    expect(changes.value).toBe(0);
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 0, y: 0 });

    release(wrapper, 500, 400);
    expect(changes.value).toBe(1);
    const moved = store.getState().schema.layout.nodes['n_ui'];
    expect(moved?.x).toBeGreaterThan(0);
    expect(moved?.y).toBeGreaterThan(0);
    expect((moved?.x ?? 1) % SNAP_STEP).toBe(0);
    expect((moved?.y ?? 1) % SNAP_STEP).toBe(0);
    // one history entry: a single undo takes the whole drag back
    act(() => store.getState().undo());
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 0, y: 0 });
    expect(store.getState().canUndo).toBe(false);
  });

  it('moves every selected node with one command', async () => {
    const store = mount();
    const wrapper = nodeEl('n_ui').parentElement as HTMLElement;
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
    // the node that was not selected stays
    expect(nodes['n_note']).toEqual({ x: 0, y: 120 });
    act(() => store.getState().undo());
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 0, y: 0 });
    expect(store.getState().schema.layout.nodes['n_ext']).toEqual({ x: 240, y: 0 });
    expect(store.getState().canUndo).toBe(false);
  });

  it('sends nothing when the node is released where it was', async () => {
    const store = mount();
    const wrapper = nodeEl('n_ui').parentElement as HTMLElement;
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
});

describe('Canvas delete', () => {
  it.each(['{Delete}', '{Backspace}'])(
    '%s removes the selected nodes in one command',
    async (key) => {
      const store = mount();
      act(() => store.getState().select({ nodes: ['n_ui', 'n_note'], edges: [] }));
      await userEvent.keyboard(key);
      await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(2));
      expect(store.getState().schema.nodes.map((n) => n.id)).toEqual(['n_ext', 'n_odd']);

      // one history entry: a single undo brings both back
      act(() => store.getState().undo());
      expect(store.getState().schema.nodes).toHaveLength(4);
      expect(store.getState().canUndo).toBe(false);
    },
  );

  it('does nothing while the focus is in a text field', async () => {
    const store = mount();
    act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));
    await userEvent.click(screen.getByLabelText('outside'));
    await userEvent.keyboard('{Delete}{Backspace}');
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('Canvas palette drop', () => {
  it('creates a node of the dropped type, named after its label, at the drop point on the grid', () => {
    const store = mount();
    drop(screen.getByTestId('canvas'), 'queue', 101, 53);
    const { nodes, layout } = store.getState().schema;
    const added = nodes.find((n) => n.type === 'queue');
    expect(added?.name).toBe('Queue');
    expect(layout.nodes[added?.id ?? '']).toEqual({ x: 96, y: 48 });
    expect(nodeEl(added?.id ?? '')).toBeTruthy();
  });

  it.each(['', 'teleporter', 'constructor'])('creates nothing for the value "%s"', (value) => {
    const store = mount();
    drop(screen.getByTestId('canvas'), value);
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(store.getState().canUndo).toBe(false);
  });

  it('reports a rejected command and keeps showing the editor state', () => {
    const onCommandRejected = vi.fn();
    const store = mount(undefined, { onCommandRejected });
    // a drop whose pointer position is not a number cannot become a node
    drop(screen.getByTestId('canvas'), 'queue', Number.NaN, 10);
    expect(onCommandRejected).toHaveBeenCalledOnce();
    expect(onCommandRejected.mock.calls[0]?.[0]).toMatchObject({ code: 'invalid_position' });
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
  });

  it('accepts a dragover of the palette type and ignores any other', () => {
    mount();
    const sheet = screen.getByTestId('canvas');
    const accepted = fireEvent.dragOver(sheet, { dataTransfer: dropData('queue') });
    const other = fireEvent.dragOver(sheet, {
      dataTransfer: { getData: () => '', types: ['text/plain'] },
    });
    // fireEvent returns false when the default was prevented
    expect(accepted).toBe(false);
    expect(other).toBe(true);
  });
});

describe('useCanvasApi', () => {
  function Status() {
    const api = useCanvasApi();
    return (
      <div>
        <output data-testid="zoom-probe">{api.zoomPercent}</output>
        <button onClick={api.zoomIn}>in</button>
        <button onClick={api.zoomOut}>out</button>
        <button onClick={api.fitView}>fit</button>
      </div>
    );
  }

  it('gives the status bar the zoom of a sheet that is a sibling', async () => {
    const store = createEditorStore(sampleSchema());
    render(
      <EditorProvider store={store}>
        <CanvasProvider>
          <Canvas />
          <Status />
        </CanvasProvider>
      </EditorProvider>,
    );
    expect(screen.getByTestId('zoom-probe').textContent).toBe('100');
    await userEvent.click(screen.getByText('in'));
    await userEvent.click(screen.getByText('out'));
    await userEvent.click(screen.getByText('fit'));
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
  });
});
