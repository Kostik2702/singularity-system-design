import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider, type EditorStore } from '../editor';
import { initI18n } from '../i18n';
import { darkTokens } from '../ui/tokens/read-tokens';
import { Canvas } from './canvas';
import { CanvasProvider, useCanvasApi } from './canvas-api';
import { sampleSchema } from './fixtures';
import { NODE_TYPE_MIME } from './handlers';
import { NODE_HEIGHT, NODE_WIDTH, SNAP_STEP } from './metrics';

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
  // the text of an edge measures itself to size the box behind it; jsdom has no SVG layout either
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

const edgeEl = (id: string) =>
  screen
    .getAllByTestId('canvas-edge')
    .find((el) => el.getAttribute('data-edge-id') === id) as HTMLElement;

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

  describe('look of a node (mockup, section 5)', () => {
    const classes = (id: string) => nodeEl(id).className.split(/\s+/);

    it('draws a node with radius 8 and its type key in 11px mono, in the colour of hints', () => {
      mount();
      expect(classes('n_ui')).toContain('rounded-lg');
      expect(darkTokens['--radius-lg']).toBe('8px');
      const key = within(nodeEl('n_ui')).getByText('client');
      expect(key.className.split(/\s+/)).toEqual(
        expect.arrayContaining(['font-mono', 'text-key', 'text-faint']),
      );
      expect(darkTokens['--text-key']).toBe('11px');
    });

    it('puts the icon on a 28px tile, radius 6, 15% of the type colour behind it, icon in the type colour', () => {
      mount();
      const tile = nodeEl('n_ui').querySelector('span.grid') as HTMLElement;
      expect(tile.className.split(/\s+/)).toEqual(
        expect.arrayContaining(['size-node-icon', 'rounded-md']),
      );
      expect(darkTokens['--spacing-node-icon']).toBe('28px');
      expect(darkTokens['--radius-md']).toBe('6px');
      expect(tile.getAttribute('style')).toContain(
        'color-mix(in srgb, var(--color-node-client) 15%, transparent)',
      );
      expect(tile.style.color).toBe('var(--color-node-client)');
    });

    it('draws the note with radius 4 and 12px text', () => {
      mount();
      expect(classes('n_note')).toContain('rounded-sm');
      expect(classes('n_note')).not.toContain('rounded-lg');
      expect(darkTokens['--radius-sm']).toBe('4px');
      const text = within(nodeEl('n_note')).getByText('Remember the retries');
      expect(text.className.split(/\s+/)).toContain('text-caption');
      expect(darkTokens['--text-caption']).toBe('12px');
    });

    it('selected node: accent border and a 1px accent ring, no outline', () => {
      const store = mount();
      act(() => store.getState().select({ nodes: ['n_ui', 'n_note'], edges: [] }));
      for (const id of ['n_ui', 'n_note']) {
        expect(classes(id)).toContain('border-accent');
        expect(classes(id)).toContain('shadow-[0_0_0_1px_var(--color-accent)]');
        expect(classes(id).some((c) => c.startsWith('outline'))).toBe(false);
      }
      expect(classes('n_ext')).not.toContain('border-accent');
    });

    it('external keeps its dashed border and shows the sheet through the gaps', () => {
      mount();
      expect(classes('n_ext')).toEqual(
        expect.arrayContaining(['border-dashed', 'bg-clip-padding']),
      );
    });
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

  it('does not show the attribution plate of React Flow', () => {
    mount();
    expect(screen.getByTestId('canvas').querySelector('.react-flow__attribution')).toBeNull();
    expect(document.body.textContent).not.toContain('React Flow');
  });
});

describe('Canvas edges', () => {
  it('draws one canvas-edge per schema edge with its id and stored type', () => {
    const schema = sampleSchema();
    schema.edges.push({
      id: 'e_2',
      type: 'carrier-pigeon',
      from: { node: 'n_ext' },
      to: { node: 'n_odd' },
    });
    mount(createEditorStore(schema));
    const edges = screen.getAllByTestId('canvas-edge');
    expect(edges.map((el) => el.getAttribute('data-edge-id'))).toEqual(['e_1', 'e_2']);
    expect(edges.map((el) => el.getAttribute('data-edge-type'))).toEqual([
      'http',
      'carrier-pigeon',
    ]);
    expect(edges.every((el) => el.getAttribute('data-selected') === 'false')).toBe(true);
  });

  it('writes the name of the edge on the line, else the label of its type, else the stored key', () => {
    const schema = sampleSchema();
    schema.edges = [
      { id: 'e_1', type: 'http', name: 'Orders', from: { node: 'n_ui' }, to: { node: 'n_ext' } },
      { id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_odd' } },
      { id: 'e_3', type: 'carrier-pigeon', from: { node: 'n_odd' }, to: { node: 'n_ui' } },
    ];
    mount(createEditorStore(schema));
    expect(screen.getAllByTestId('canvas-edge').map((el) => el.textContent)).toEqual([
      'Orders',
      'Async',
      'carrier-pigeon',
    ]);
  });

  it('draws the line of the type: dashed only for async, arrows at both ends only for websocket', () => {
    const schema = sampleSchema();
    schema.edges = [
      { id: 'e_1', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_ext' } },
      { id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_odd' } },
      { id: 'e_3', type: 'websocket', from: { node: 'n_odd' }, to: { node: 'n_ui' } },
    ];
    mount(createEditorStore(schema));
    const look = (id: string) => {
      const el = screen
        .getAllByTestId('canvas-edge')
        .find((e) => e.getAttribute('data-edge-id') === id) as Element;
      const path = el.querySelector('.react-flow__edge-path') as SVGPathElement;
      return {
        dashed: path.style.strokeDasharray !== '',
        start: path.getAttribute('marker-start') !== null,
        end: path.getAttribute('marker-end') !== null,
      };
    };
    expect(look('e_1')).toEqual({ dashed: false, start: false, end: true });
    expect(look('e_2')).toEqual({ dashed: true, start: false, end: true });
    expect(look('e_3')).toEqual({ dashed: false, start: true, end: true });
  });

  it('shows an edge added to the editor and drops one that is removed', () => {
    const store = mount();
    act(() => {
      store.getState().dispatch({
        type: 'addEdge',
        args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_odd' },
      });
    });
    expect(screen.getAllByTestId('canvas-edge')).toHaveLength(2);
    act(() => store.getState().undo());
    expect(screen.getAllByTestId('canvas-edge')).toHaveLength(1);
  });

  describe('an edge from a node to itself', () => {
    const loopSchema = () => {
      const schema = sampleSchema();
      schema.edges.push({
        id: 'e_loop',
        type: 'http',
        from: { node: 'n_ui' },
        to: { node: 'n_ui' },
      });
      return schema;
    };
    const pathOf = (id: string) =>
      edgeEl(id).querySelector('.react-flow__edge-path') as SVGPathElement;

    it('is one canvas-edge with the attributes of any other, its type and the text of its type', () => {
      mount(createEditorStore(loopSchema()));
      expect(screen.getAllByTestId('canvas-edge')).toHaveLength(2);
      const loop = edgeEl('e_loop');
      expect(loop.getAttribute('data-edge-type')).toBe('http');
      expect(loop.getAttribute('data-selected')).toBe('false');
      expect(loop.textContent).toBe('HTTP');
    });

    it('is drawn as a line that goes out of the node and back, not as a point or a stub', () => {
      mount(createEditorStore(loopSchema()));
      const d = pathOf('e_loop').getAttribute('d') ?? '';
      const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      const xs = numbers.filter((_, i) => i % 2 === 0);
      const ys = numbers.filter((_, i) => i % 2 === 1);
      expect(d.startsWith('M')).toBe(true);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(NODE_WIDTH / 2);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(NODE_HEIGHT / 2);
      expect(pathOf('e_loop').getAttribute('marker-end')).not.toBeNull();
    });

    it('leaves the line of an ordinary edge as it was', () => {
      mount(createEditorStore(loopSchema()));
      expect(pathOf('e_1').getAttribute('d')).not.toBe(pathOf('e_loop').getAttribute('d'));
      expect(edgeEl('e_1').textContent).toBe('HTTP');
    });

    it('is selected by a click, and drawn dashed with the text of its new type when it becomes async', () => {
      const store = mount(createEditorStore(loopSchema()));
      fireEvent.click(edgeEl('e_loop'));
      expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_loop'] });
      expect(edgeEl('e_loop').getAttribute('data-selected')).toBe('true');
      act(() =>
        store.getState().dispatch({ type: 'updateEdge', id: 'e_loop', patch: { type: 'async' } }),
      );
      expect(edgeEl('e_loop').getAttribute('data-edge-type')).toBe('async');
      expect(edgeEl('e_loop').textContent).toBe('Async');
      expect(pathOf('e_loop').style.strokeDasharray).not.toBe('');
    });

    it('is added by one command and removed and restored by undo and redo', () => {
      const store = mount();
      act(() => {
        store.getState().dispatch({
          type: 'addEdge',
          args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ui' },
        });
      });
      expect(screen.getAllByTestId('canvas-edge')).toHaveLength(2);
      act(() => store.getState().undo());
      expect(screen.getAllByTestId('canvas-edge')).toHaveLength(1);
      act(() => store.getState().redo());
      expect(screen.getAllByTestId('canvas-edge')).toHaveLength(2);
      expect(edgeEl('e_new').getAttribute('data-edge-type')).toBe('generic');
    });
  });

  it('draws a connection point on each side of every node but the note', () => {
    mount();
    const sides = (id: string) =>
      [...nodeEl(id).parentElement!.querySelectorAll('.react-flow__handle')]
        .map((h) => h.getAttribute('data-handlepos'))
        .sort();
    expect(sides('n_ui')).toEqual(['bottom', 'left', 'right', 'top']);
    expect(sides('n_odd')).toEqual(['bottom', 'left', 'right', 'top']);
    expect(sides('n_note')).toEqual([]);
  });

  it('lets a connection start and end at every connection point', () => {
    mount();
    const handles = [...nodeEl('n_ui').parentElement!.querySelectorAll('.react-flow__handle')];
    expect(handles).toHaveLength(4);
    for (const handle of handles) {
      expect(handle.classList.contains('connectablestart')).toBe(true);
      expect(handle.classList.contains('connectableend')).toBe(true);
    }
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

  it('shows the selected edges of the editor in data-selected', () => {
    const store = mount();
    act(() => store.getState().select({ nodes: [], edges: ['e_1'] }));
    expect(edgeEl('e_1').getAttribute('data-selected')).toBe('true');
    expect(edgeEl('e_1').classList.contains('selected')).toBe(true);
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(edgeEl('e_1').getAttribute('data-selected')).toBe('false');
  });

  it('writes a click on an edge into the editor selection and takes the selection off the nodes', () => {
    const store = mount();
    fireEvent.click(nodeEl('n_ui'));
    expect(store.getState().selection).toEqual({ nodes: ['n_ui'], edges: [] });
    fireEvent.click(edgeEl('e_1'));
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_1'] });
    expect(edgeEl('e_1').getAttribute('data-selected')).toBe('true');
    expect(nodeEl('n_ui').getAttribute('data-selected')).toBe('false');
  });

  it('takes the selection off the edges when a node is clicked', () => {
    const store = mount();
    fireEvent.click(edgeEl('e_1'));
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_1'] });
    fireEvent.click(nodeEl('n_odd'));
    expect(store.getState().selection).toEqual({ nodes: ['n_odd'], edges: [] });
    expect(edgeEl('e_1').getAttribute('data-selected')).toBe('false');
  });

  it('adds to the selection with the modifier key, nodes and edges together', async () => {
    const store = mount();
    fireEvent.click(nodeEl('n_odd'));
    await userEvent.keyboard('{Control>}');
    fireEvent.click(edgeEl('e_1'), { ctrlKey: true });
    await userEvent.keyboard('{/Control}');
    expect(store.getState().selection).toEqual({ nodes: ['n_odd'], edges: ['e_1'] });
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

  it.each(['{Delete}', '{Backspace}'])(
    '%s removes the selected edge in one command',
    async (key) => {
      const store = mount();
      fireEvent.click(edgeEl('e_1'));
      await userEvent.keyboard(key);
      await waitFor(() => expect(screen.queryAllByTestId('canvas-edge')).toHaveLength(0));
      expect(store.getState().schema.edges).toEqual([]);
      expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
      act(() => store.getState().undo());
      expect(store.getState().schema.edges).toHaveLength(1);
      expect(store.getState().canUndo).toBe(false);
    },
  );

  it('removes a selected node with its edges in one command', async () => {
    const store = mount();
    act(() => store.getState().select({ nodes: ['n_ui'], edges: ['e_1'] }));
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(3));
    expect(store.getState().schema.edges).toEqual([]);
    act(() => store.getState().undo());
    expect(store.getState().schema.edges).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
  });

  it('removes selected nodes and an edge that is not theirs, edges first', async () => {
    const schema = sampleSchema();
    schema.edges.push({ id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_odd' } });
    const store = mount(createEditorStore(schema));
    const commands: string[] = [];
    store.subscribe((state, previous) => {
      if (state.schema.edges.length < previous.schema.edges.length) commands.push('edges');
      if (state.schema.nodes.length < previous.schema.nodes.length) commands.push('nodes');
    });
    act(() => store.getState().select({ nodes: ['n_note'], edges: ['e_2'] }));
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(3));
    expect(commands).toEqual(['edges', 'nodes']);
    expect(store.getState().schema.edges.map((e) => e.id)).toEqual(['e_1']);
    // the editor has no command for both: two undo steps
    act(() => store.getState().undo());
    expect(store.getState().schema.nodes).toHaveLength(4);
    act(() => store.getState().undo());
    expect(store.getState().schema.edges).toHaveLength(2);
    expect(store.getState().canUndo).toBe(false);
  });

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
    expect(layout.nodes[added?.id ?? '']).toEqual({ x: 0, y: 12 });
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

describe('Canvas view on open', () => {
  const viewportTransform = () =>
    (document.querySelector('.react-flow__viewport') as HTMLElement).style.transform;
  const emptySchema = () => ({
    ...sampleSchema(),
    nodes: [],
    edges: [],
    layout: { nodes: {}, edges: {} },
  });

  it('fits a schema that has nodes into the sheet when it opens', async () => {
    const store = mount();
    // jsdom has no resize observer, so the queued fit runs on the first update of the nodes
    act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));
    await waitFor(() => expect(viewportTransform()).not.toBe('translate(0px) scale(1)'));
  });

  it('keeps the view and puts the first node on an empty sheet under the pointer', async () => {
    const store = mount(createEditorStore(emptySchema()));
    const before = viewportTransform();
    drop(screen.getByTestId('canvas'), 'client', 101, 53);
    const { nodes, layout } = store.getState().schema;
    expect(nodes).toHaveLength(1);
    const id = nodes[0]?.id ?? '';
    await waitFor(() => expect(nodeEl(id)).toBeTruthy());
    // a later update of the nodes is what lets a queued fit run
    act(() => store.getState().select({ nodes: [id], edges: [] }));
    act(() => store.getState().select({ nodes: [], edges: [] }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(viewportTransform()).toBe(before);
    expect(layout.nodes[id]).toEqual({ x: 0, y: 12 });
  });
});
