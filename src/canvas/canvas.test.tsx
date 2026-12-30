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
import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import type { CanvasApi } from '@/common/types/canvas/canvas-api';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n, setLanguage } from '@/i18n';
import { darkTokens } from '@/ui/tokens/read-tokens';
import { Canvas } from './canvas';
import { CanvasProvider, useCanvasApi } from './canvas-api';
import { sampleSchema } from './testing/fixtures';
import { mountSheet, stubSheetDom } from './testing/fixtures-dom';
import { EDGE_RAISE } from './edge/edge-style';
import { NODE_TYPE_MIME } from './node/palette-drop';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT, SNAP_STEP } from './metrics';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(cleanup);

function mount(
  store: EditorStore = createEditorStore(sampleSchema()),
  props: ComponentProps<typeof Canvas> = {},
) {
  return mountSheet(store, props, <input aria-label="outside" />);
}

function mountWith(props: ComponentProps<typeof Canvas>) {
  return mount(createEditorStore(sampleSchema()), props);
}

function edgeElement(id: string) {
  return screen
    .getAllByTestId('canvas-edge')
    .find((element) => element.getAttribute('data-edge-id') === id) as HTMLElement;
}

/** The name of an edge: it is in the layer of names, not inside the element of the edge. */
function labelElement(id: string) {
  return screen
    .getAllByTestId('canvas-edge-label')
    .find((element) => element.getAttribute('data-edge-id') === id) as HTMLElement;
}

function nodeElement(id: string) {
  return screen
    .getAllByTestId('canvas-node')
    .find((element) => element.getAttribute('data-node-id') === id) as HTMLElement;
}

/** `jsdom` has no `DragEvent`, so the pointer coordinates are put on the event by hand. */
function drop(target: HTMLElement, value: string, { x: clientX, y: clientY } = { x: 10, y: 10 }) {
  const event = createEvent.drop(target, { dataTransfer: dropData(value) });

  Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } });
  fireEvent(target, event);
}

function firstNodeCorner(store: EditorStore): Point | undefined {
  const { nodes, layout } = store.getState().schema;

  return layout.nodes[nodes[0]?.id ?? ''];
}

function dropData(value: string) {
  return {
    getData: (type: string) => (type === NODE_TYPE_MIME ? value : ''),
    types: [NODE_TYPE_MIME],
  };
}

describe('forced colours', () => {
  const system = [
    'forced-colors:[--color-canvas:Canvas]',
    'forced-colors:[--color-grid:GrayText]',
    'forced-colors:[--color-edge:CanvasText]',
    'forced-colors:[--color-accent:Highlight]',
    'forced-colors:[--color-node:Canvas]',
    String.raw`forced-colors:[&_.react-flow\_\_selection]:outline-1`,
    String.raw`forced-colors:[&_.react-flow\_\_selection]:outline-[Highlight]`,
  ];

  it('the sheet of the screen takes the system colours in that mode only', () => {
    mount();
    expect([...screen.getByTestId('canvas').classList]).toEqual(expect.arrayContaining(system));
  });

  it('the sheet of a picture keeps the colours of the theme', () => {
    mountWith({ shouldShowHandles: false });
    expect(screen.getByTestId('canvas').className).not.toContain('forced-colors');
  });
});

describe('Canvas test contract', () => {
  it('puts data-testid="canvas" on the sheet and one canvas-node per schema node', () => {
    mount();
    expect(screen.getByTestId('canvas')).toBeTruthy();
    const nodes = screen.getAllByTestId('canvas-node');

    expect(nodes.map((element) => element.getAttribute('data-node-id'))).toEqual([
      'n_ui',
      'n_ext',
      'n_note',
      'n_odd',
    ]);
    expect(nodes.map((element) => element.getAttribute('data-node-type'))).toEqual([
      'client',
      'external',
      'note',
      'teleporter',
    ]);
    expect(nodes.every((element) => element.getAttribute('data-selected') === 'false')).toBe(true);
  });

  it('labels the sheet for screen readers with the translated name', () => {
    mount();
    expect(screen.getByTestId('canvas').getAttribute('aria-label')).toBe('Diagram sheet');
  });

  describe('look of a node (mockup, section 5)', () => {
    const classes = (id: string) => nodeElement(id).className.split(/\s+/);

    it('draws a node with radius 8 and its type key in 11px mono, in the colour of hints', () => {
      mount();
      expect(classes('n_ui')).toContain('rounded-lg');
      expect(darkTokens['--radius-lg']).toBe('8px');
      const key = within(nodeElement('n_ui')).getByText('client');

      expect(key.className.split(/\s+/)).toEqual(
        expect.arrayContaining(['font-mono', 'text-key', 'text-faint']),
      );
      expect(darkTokens['--text-key']).toBe('11px');
    });

    it('puts the icon on a 28px tile, radius 6, 15% of the type colour behind it, icon in the type colour', () => {
      mount();
      const tile = nodeElement('n_ui').querySelector('span.grid') as HTMLElement;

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
      const text = within(nodeElement('n_note')).getByText('Remember the retries');

      expect(text.className.split(/\s+/)).toContain('text-caption');
      expect(darkTokens['--text-caption']).toBe('12px');
    });

    it('selected node: accent border and a 1px accent ring, no outline', () => {
      const store = mount();

      act(() => store.getState().select({ nodes: ['n_ui', 'n_note'], edges: [] }));

      for (const id of ['n_ui', 'n_note']) {
        expect(classes(id)).toContain('border-accent');
        expect(classes(id)).toContain('shadow-[0_0_0_1px_var(--color-accent)]');
        expect(classes(id).some((className) => className.startsWith('outline'))).toBe(false);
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
    expect(nodeElement('n_note').querySelector('svg')).toBeNull();
    expect(nodeElement('n_ui').querySelector('svg')).not.toBeNull();
    const dashed = screen
      .getAllByTestId('canvas-node')
      .filter((element) => element.className.includes('border-dashed'))
      .map((element) => element.getAttribute('data-node-id'));

    expect(dashed).toEqual(['n_ext']);
  });

  it('draws an unknown type as a generic node that shows the stored key', () => {
    mount();
    const odd = nodeElement('n_odd');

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

describe('Canvas spoken names', () => {
  const spokenNode = (id: string) =>
    nodeElement(id).closest('.react-flow__node')?.getAttribute('aria-label');

  it('names the nodes and the edge for a screen reader', () => {
    mount();
    expect(spokenNode('n_ui')).toBe('Node Chat UI');
    expect(edgeElement('e_1').getAttribute('aria-label')).toBe('Edge from Chat UI to Payments');
  });

  it('follows the language of the app', async () => {
    const view = render(
      <EditorProvider store={createEditorStore(sampleSchema())}>
        <Canvas />
      </EditorProvider>,
    );

    try {
      await act(() => setLanguage('ru'));
      expect(screen.getByTestId('canvas').getAttribute('aria-label')).toBe('Лист схемы');
      expect(spokenNode('n_ui')).toBe('Узел Chat UI');
      expect(edgeElement('e_1').getAttribute('aria-label')).toBe('Связь от Chat UI к Payments');
    } finally {
      await act(() => setLanguage('en'));
      view.unmount();
    }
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

    expect(edges.map((element) => element.getAttribute('data-edge-id'))).toEqual(['e_1', 'e_2']);
    expect(edges.map((element) => element.getAttribute('data-edge-type'))).toEqual([
      'http',
      'carrier-pigeon',
    ]);
    expect(edges.every((element) => element.getAttribute('data-selected') === 'false')).toBe(true);
  });

  it('writes the name of the edge on the line, else the label of its type, else the stored key', () => {
    const schema = sampleSchema();

    schema.edges = [
      { id: 'e_1', type: 'http', name: 'Orders', from: { node: 'n_ui' }, to: { node: 'n_ext' } },
      { id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_odd' } },
      { id: 'e_3', type: 'carrier-pigeon', from: { node: 'n_odd' }, to: { node: 'n_ui' } },
    ];
    mount(createEditorStore(schema));
    expect(
      screen.getAllByTestId('canvas-edge-label').map((element) => element.textContent),
    ).toEqual(['Orders', 'Async', 'carrier-pigeon']);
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
      const edgeElement = screen
        .getAllByTestId('canvas-edge')
        .find((element) => element.getAttribute('data-edge-id') === id) as Element;
      const path = edgeElement.querySelector('.react-flow__edge-path') as SVGPathElement;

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
      edgeElement(id).querySelector('.react-flow__edge-path') as SVGPathElement;

    it('is one canvas-edge with the attributes of any other, its type and the text of its type', () => {
      mount(createEditorStore(loopSchema()));
      expect(screen.getAllByTestId('canvas-edge')).toHaveLength(2);
      const loop = edgeElement('e_loop');

      expect(loop.getAttribute('data-edge-type')).toBe('http');
      expect(loop.getAttribute('data-selected')).toBe('false');
      expect(labelElement('e_loop').textContent).toBe('HTTP');
    });

    it('is drawn as a line that goes out of the node and back, not as a point or a stub', () => {
      mount(createEditorStore(loopSchema()));
      const pathData = pathOf('e_loop').getAttribute('d') ?? '';
      const numbers = (pathData.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      const xs = numbers.filter((_, i) => i % 2 === 0);
      const ys = numbers.filter((_, i) => i % 2 === 1);

      expect(pathData.startsWith('M')).toBe(true);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(NODE_WIDTH / 2);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(NODE_HEIGHT / 2);
      expect(pathOf('e_loop').getAttribute('marker-end')).not.toBeNull();
    });

    it('leaves the line of an ordinary edge as it was', () => {
      mount(createEditorStore(loopSchema()));
      expect(pathOf('e_1').getAttribute('d')).not.toBe(pathOf('e_loop').getAttribute('d'));
      expect(labelElement('e_1').textContent).toBe('HTTP');
    });

    it('is selected by a click, and drawn dashed with the text of its new type when it becomes async', () => {
      const store = mount(createEditorStore(loopSchema()));

      fireEvent.click(edgeElement('e_loop'));
      expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_loop'] });
      expect(edgeElement('e_loop').getAttribute('data-selected')).toBe('true');
      act(() =>
        store.getState().dispatch({ type: 'updateEdge', id: 'e_loop', patch: { type: 'async' } }),
      );
      expect(edgeElement('e_loop').getAttribute('data-edge-type')).toBe('async');
      expect(labelElement('e_loop').textContent).toBe('Async');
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
      expect(edgeElement('e_new').getAttribute('data-edge-type')).toBe('generic');
    });
  });

  it('draws a connection point on each side of every node but the note', () => {
    mount();
    const sides = (id: string) =>
      [...nodeElement(id).parentElement!.querySelectorAll('.react-flow__handle')]
        .map((element) => element.getAttribute('data-handlepos'))
        .sort();

    expect(sides('n_ui')).toEqual(['bottom', 'left', 'right', 'top']);
    expect(sides('n_odd')).toEqual(['bottom', 'left', 'right', 'top']);
    expect(sides('n_note')).toEqual([]);
  });

  it('lets a connection start and end at every connection point', () => {
    mount();
    const handles = [...nodeElement('n_ui').parentElement!.querySelectorAll('.react-flow__handle')];

    expect(handles).toHaveLength(4);

    for (const handle of handles) {
      expect(handle.classList.contains('connectablestart')).toBe(true);
      expect(handle.classList.contains('connectableend')).toBe(true);
    }
  });
});

describe('Canvas names of edges', () => {
  // `e_1` and `e_2` run side by side, so the line of one can cross the name of the other; `e_loop` is a loop
  const schemaWithNames = () => {
    const schema = sampleSchema();

    schema.edges = [
      { id: 'e_1', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_ext' } },
      { id: 'e_2', type: 'async', name: 'Orders', from: { node: 'n_ui' }, to: { node: 'n_odd' } },
      { id: 'e_loop', type: 'grpc', from: { node: 'n_ext' }, to: { node: 'n_ext' } },
    ];

    return schema;
  };

  const follows = (before: Element, after: Element) =>
    Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);
  /** The z-index React Flow gave the SVG of an edge. */
  const lineZ = (id: string) => Number((edgeElement(id).closest('svg') as SVGElement).style.zIndex);
  const nameZ = (id: string) => Number(labelElement(id).style.zIndex);

  it('writes the name of every edge once, in an element of its own that carries the id of the edge', () => {
    mount(createEditorStore(schemaWithNames()));
    const labels = screen.getAllByTestId('canvas-edge-label');

    expect(
      labels.map((element) => [element.getAttribute('data-edge-id'), element.textContent]),
    ).toEqual([
      ['e_1', 'HTTP'],
      ['e_2', 'Orders'],
      ['e_loop', 'gRPC'],
    ]);
    // The text is in the document once: found by text once, and not repeated inside the edge
    expect(screen.getAllByText('Orders')).toHaveLength(1);
    expect(document.body.textContent?.split('Orders')).toHaveLength(2);

    for (const element of screen.getAllByTestId('canvas-edge')) {
      expect(element.textContent).toBe('');
    }
  });

  it('leaves the name to assistive technology on the edge, and hides the drawn one from it', () => {
    mount(createEditorStore(schemaWithNames()));
    expect(
      screen
        .getAllByTestId('canvas-edge')
        .map((element) => [element.getAttribute('aria-label'), element.role]),
    ).toEqual([
      ['Edge from Chat UI to Payments', 'group'],
      ['Edge Orders from Chat UI to Mystery', 'group'],
      ['Edge from Payments to Payments', 'group'],
    ]);

    for (const element of screen.getAllByTestId('canvas-edge-label')) {
      expect(element.getAttribute('aria-hidden')).toBe('true');
      expect(element.closest('[data-testid=canvas-edge]')).toBeNull();
    }

    // `getByRole` skips what is hidden: the name is read once, from the edge
    expect(
      screen.getAllByRole('group', { name: 'Edge Orders from Chat UI to Mystery' }),
    ).toHaveLength(1);
  });

  it('draws the names after all the lines, so that no line crosses a name', () => {
    mount(createEditorStore(schemaWithNames()));
    const lines = screen.getAllByTestId('canvas-edge');
    const labels = screen.getAllByTestId('canvas-edge-label');

    expect(lines).toHaveLength(3);

    for (const label of labels) {
      for (const line of lines) {
        expect(follows(line, label)).toBe(true);
      }

      for (const line of lines) {
        expect(nameZ(label.dataset.edgeId as string)).toBeGreaterThanOrEqual(
          lineZ(line.dataset.edgeId as string),
        );
      }
    }
  });

  it.each([
    ['nothing is selected', { nodes: [], edges: [] }],
    ['an edge is selected', { nodes: [], edges: ['e_2'] }],
    ['a node is selected, and the lines of its edges are raised', { nodes: ['n_ui'], edges: [] }],
    ['a node and one of its edges are selected', { nodes: ['n_ui'], edges: ['e_2'] }],
    ['the loop is selected, with its node', { nodes: ['n_ext'], edges: ['e_loop'] }],
  ])(
    'keeps every name over the line that React Flow raised highest when %s',
    (_what, selection) => {
      const store = mount(createEditorStore(schemaWithNames()));

      act(() => store.getState().select(selection));
      const highest = Math.max(...['e_1', 'e_2', 'e_loop'].map(lineZ));

      for (const id of ['e_1', 'e_2', 'e_loop']) {
        expect(nameZ(id)).toBeGreaterThanOrEqual(highest);
      }
    },
  );

  it.each([
    ['nothing is selected', { nodes: [], edges: [] }, 0],
    ['an edge is selected', { nodes: [], edges: ['e_2'] }, EDGE_RAISE],
    ['a node with edges is selected', { nodes: ['n_ui'], edges: [] }, EDGE_RAISE],
    ['a node with no edge is selected', { nodes: ['n_note'], edges: [] }, 0],
    [
      'a node and one of its edges are selected',
      { nodes: ['n_ui'], edges: ['e_2'] },
      2 * EDGE_RAISE,
    ],
    [
      'the loop is selected, with its node',
      { nodes: ['n_ext'], edges: ['e_loop'] },
      2 * EDGE_RAISE,
    ],
  ])('puts every name on the layer of the highest line when %s', (_what, selection, layer) => {
    const store = mount(createEditorStore(schemaWithNames()));

    act(() => store.getState().select(selection));
    expect(['e_1', 'e_2', 'e_loop'].map(nameZ)).toEqual([layer, layer, layer]);
  });

  it('lowers the names again when the selection goes', () => {
    const store = mount(createEditorStore(schemaWithNames()));

    act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));
    expect(nameZ('e_1')).toBe(EDGE_RAISE);
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(['e_1', 'e_2', 'e_loop'].map(nameZ)).toEqual([0, 0, 0]);
  });

  it('does not lift the names over the nodes while no line is raised', () => {
    mount(createEditorStore(schemaWithNames()));
    const layer = labelElement('e_1').parentElement as HTMLElement;
    const nodes = nodeElement('n_ui').closest('.react-flow__nodes') as HTMLElement;

    expect(follows(layer, nodes)).toBe(true);
    expect(nameZ('e_1')).toBe(0);
    expect(
      Number((nodeElement('n_ui').closest('.react-flow__node') as HTMLElement).style.zIndex),
    ).toBe(0);
  });

  it('frames the name in the colour of the line: accent for the selected edge, also for a loop', () => {
    const store = mount(createEditorStore(schemaWithNames()));

    expect(labelElement('e_1').style.borderColor).toBe('var(--color-edge)');
    act(() => store.getState().select({ nodes: [], edges: ['e_1'] }));
    expect(labelElement('e_1').style.borderColor).toBe('var(--color-accent)');
    expect(labelElement('e_2').style.borderColor).toBe('var(--color-edge)');
    act(() => store.getState().select({ nodes: [], edges: ['e_loop'] }));
    expect(labelElement('e_loop').style.borderColor).toBe('var(--color-accent)');
    expect(labelElement('e_loop').textContent).toBe('gRPC');
    expect(screen.getAllByTestId('canvas-edge-label')).toHaveLength(3);
    expect(labelElement('e_1').style.borderColor).toBe('var(--color-edge)');
  });

  it('sets the name in the middle of the line, and the name of a loop on its upper stretch', () => {
    mount(createEditorStore(schemaWithNames()));
    const at = (id: string) => {
      const [x = NaN, y = NaN] = [
        ...labelElement(id).style.transform.matchAll(/translate\(([-\d.]+)px, ([-\d.]+)px\)/g),
      ].flatMap((match) => [Number(match[1]), Number(match[2])]);

      return { x, y };
    };

    const points = (id: string) =>
      ((edgeElement(id).querySelector('.react-flow__edge-path') as Element).getAttribute('d') ?? '')
        .match(/-?\d+(\.\d+)?/g)!
        .map(Number);
    // `e_1` is a straight line from the right side of one node to the left side of the next
    const [startX = NaN, startY = NaN, endX = NaN, endY = NaN] = points('e_1');

    expect(at('e_1')).toEqual({ x: (startX + endX) / 2, y: (startY + endY) / 2 });
    const loop = points('e_loop');

    expect(at('e_loop').y).toBe(Math.min(...loop.filter((_, i) => i % 2 === 1)));
  });

  it('selects the edge by a click on its name, as a click on the line does', () => {
    const store = mount(createEditorStore(schemaWithNames()));

    fireEvent.click(nodeElement('n_ui'));
    expect(store.getState().selection).toEqual({ nodes: ['n_ui'], edges: [] });
    fireEvent.click(labelElement('e_2'));
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_2'] });
    expect(edgeElement('e_2').getAttribute('data-selected')).toBe('true');
    expect(nodeElement('n_ui').getAttribute('data-selected')).toBe('false');
    fireEvent.click(edgeElement('e_1'));
    const byLine = store.getState().selection;

    fireEvent.click(labelElement('e_1'));
    expect(store.getState().selection).toEqual(byLine);
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_1'] });
  });

  it('selects a loop by a click on its name', () => {
    const store = mount(createEditorStore(schemaWithNames()));

    fireEvent.click(labelElement('e_loop'));
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_loop'] });
    expect(edgeElement('e_loop').getAttribute('data-selected')).toBe('true');
  });

  it('adds to the selection by a click on a name with the modifier key, as a click on the line does', async () => {
    const store = mount(createEditorStore(schemaWithNames()));

    fireEvent.click(labelElement('e_1'));
    await userEvent.keyboard('{Control>}');
    fireEvent.click(labelElement('e_2'), { ctrlKey: true });
    await userEvent.keyboard('{/Control}');
    expect([...store.getState().selection.edges].sort()).toEqual(['e_1', 'e_2']);
  });

  it('draws no name for an edge that has nothing to write, and still draws the edge', () => {
    const schema = schemaWithNames();

    schema.edges = [{ id: 'e_1', type: '', from: { node: 'n_ui' }, to: { node: 'n_ext' } }];
    mount(createEditorStore(schema));
    expect(screen.getAllByTestId('canvas-edge')).toHaveLength(1);
    expect(screen.queryByTestId('canvas-edge-label')).toBeNull();
  });

  it('follows the edge: gone with it, back with undo, and rewritten with its name and type', () => {
    const store = mount(createEditorStore(schemaWithNames()));

    act(() => store.getState().dispatch({ type: 'removeEdges', ids: ['e_2'] }));
    expect(screen.getAllByTestId('canvas-edge-label')).toHaveLength(2);
    expect(screen.queryByText('Orders')).toBeNull();
    act(() => store.getState().undo());
    expect(labelElement('e_2').textContent).toBe('Orders');
    act(() =>
      store.getState().dispatch({ type: 'updateEdge', id: 'e_2', patch: { name: 'Billing' } }),
    );
    expect(labelElement('e_2').textContent).toBe('Billing');
    expect(edgeElement('e_2').getAttribute('aria-label')).toBe(
      'Edge Billing from Chat UI to Mystery',
    );
    expect(screen.queryByText('Orders')).toBeNull();
  });
});

describe('Canvas selection', () => {
  it('shows the editor selection in data-selected', () => {
    const store = mount();

    act(() => store.getState().select({ nodes: ['n_ext', 'n_odd'], edges: [] }));
    expect(nodeElement('n_ext').getAttribute('data-selected')).toBe('true');
    expect(nodeElement('n_odd').getAttribute('data-selected')).toBe('true');
    expect(nodeElement('n_ui').getAttribute('data-selected')).toBe('false');
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(nodeElement('n_ext').getAttribute('data-selected')).toBe('false');
  });

  it('writes a click on a node into the editor selection', async () => {
    const store = mount();

    fireEvent.click(nodeElement('n_note'));
    expect(store.getState().selection.nodes).toEqual(['n_note']);
    expect(nodeElement('n_note').getAttribute('data-selected')).toBe('true');
    fireEvent.click(nodeElement('n_ui'));
    expect(store.getState().selection.nodes).toEqual(['n_ui']);
  });

  it('shows the selected edges of the editor in data-selected', () => {
    const store = mount();

    act(() => store.getState().select({ nodes: [], edges: ['e_1'] }));
    expect(edgeElement('e_1').getAttribute('data-selected')).toBe('true');
    expect(edgeElement('e_1').classList.contains('selected')).toBe(true);
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(edgeElement('e_1').getAttribute('data-selected')).toBe('false');
  });

  it('writes a click on an edge into the editor selection and takes the selection off the nodes', () => {
    const store = mount();

    fireEvent.click(nodeElement('n_ui'));
    expect(store.getState().selection).toEqual({ nodes: ['n_ui'], edges: [] });
    fireEvent.click(edgeElement('e_1'));
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_1'] });
    expect(edgeElement('e_1').getAttribute('data-selected')).toBe('true');
    expect(nodeElement('n_ui').getAttribute('data-selected')).toBe('false');
  });

  it('takes the selection off the edges when a node is clicked', () => {
    const store = mount();

    fireEvent.click(edgeElement('e_1'));
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e_1'] });
    fireEvent.click(nodeElement('n_odd'));
    expect(store.getState().selection).toEqual({ nodes: ['n_odd'], edges: [] });
    expect(edgeElement('e_1').getAttribute('data-selected')).toBe('false');
  });

  it('adds to the selection with the modifier key, nodes and edges together', async () => {
    const store = mount();

    fireEvent.click(nodeElement('n_odd'));
    await userEvent.keyboard('{Control>}');
    fireEvent.click(edgeElement('e_1'), { ctrlKey: true });
    await userEvent.keyboard('{/Control}');
    expect(store.getState().selection).toEqual({ nodes: ['n_odd'], edges: ['e_1'] });
  });
});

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

describe('Canvas delete', () => {
  it.each(['{Delete}', '{Backspace}'])(
    '%s removes the selected nodes in one command',
    async (key) => {
      const store = mount();

      act(() => store.getState().select({ nodes: ['n_ui', 'n_note'], edges: [] }));
      await userEvent.keyboard(key);
      await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(2));
      expect(store.getState().schema.nodes.map((node) => node.id)).toEqual(['n_ext', 'n_odd']);

      // One history entry: a single undo brings both back
      act(() => store.getState().undo());
      expect(store.getState().schema.nodes).toHaveLength(4);
      expect(store.getState().canUndo).toBe(false);
    },
  );

  it.each(['{Delete}', '{Backspace}'])(
    '%s removes the selected edge in one command',
    async (key) => {
      const store = mount();

      fireEvent.click(edgeElement('e_1'));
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
      if (state.schema.edges.length < previous.schema.edges.length) {
        commands.push('edges');
      }

      if (state.schema.nodes.length < previous.schema.nodes.length) {
        commands.push('nodes');
      }
    });

    act(() => store.getState().select({ nodes: ['n_note'], edges: ['e_2'] }));
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(3));
    expect(commands).toEqual(['edges', 'nodes']);
    expect(store.getState().schema.edges.map((edge) => edge.id)).toEqual(['e_1']);
    // The editor has no command for both: two undo steps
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

  // The screen shows the sheet as unavailable by an attribute on an element around it
  describe.each(['inert', 'hidden'])('on a sheet under %s', (attribute) => {
    function mountAround() {
      const store = createEditorStore(sampleSchema());

      render(
        <EditorProvider store={store}>
          <div data-testid="around">
            <Canvas />
          </div>
        </EditorProvider>,
      );

      return { store, around: screen.getByTestId('around') };
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    it.each(['{Delete}', '{Backspace}'])(
      '%s removes nothing, and a new press removes the same selection in one step',
      async (key) => {
        const { store, around } = mountAround();

        act(() => store.getState().select({ nodes: ['n_ui'], edges: ['e_1'] }));
        around.setAttribute(attribute, '');
        await userEvent.keyboard(key);
        await settle();
        expect(store.getState().schema.nodes).toHaveLength(4);
        expect(store.getState().schema.edges).toHaveLength(1);
        expect(store.getState().canUndo).toBe(false);
        expect(store.getState().selection).toEqual({ nodes: ['n_ui'], edges: ['e_1'] });

        around.removeAttribute(attribute);
        await userEvent.keyboard(key);
        await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
        act(() => store.getState().undo());
        expect(store.getState().schema.nodes).toHaveLength(4);
        expect(store.getState().canUndo).toBe(false);
      },
    );

    it('a key held until the sheet is back removes nothing, its repeats neither', async () => {
      const { store, around } = mountAround();

      act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));
      around.setAttribute(attribute, '');
      const user = userEvent.setup();

      await user.keyboard('{Delete>}');
      await settle();
      around.removeAttribute(attribute);
      fireEvent.keyDown(document.body, { key: 'Delete', code: 'Delete', repeat: true });
      await settle();
      expect(store.getState().schema.nodes).toHaveLength(4);
      expect(store.getState().canUndo).toBe(false);

      // The release is heard: the next press is a press again
      await user.keyboard('{/Delete}{Delete}');
      await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
    });
  });

  describe('under an overlay', () => {
    const covers: [string, Record<string, string>][] = [
      ['a dialog', { role: 'dialog' }],
      ['aria-modal', { 'aria-modal': 'true' }],
      ['a hidden page root', { 'aria-hidden': 'true' }],
      ['an inert page root', { inert: '' }],
    ];
    const added: Element[] = [];

    afterEach(() => {
      added.splice(0).forEach((element) => element.remove());
    });

    function openOverlay(attributes: Record<string, string>) {
      const element = document.createElement('div');

      for (const [name, value] of Object.entries(attributes)) {
        element.setAttribute(name, value);
      }

      element.innerHTML = '<button>inside</button>';
      document.body.append(element);
      added.push(element);

      return element;
    }

    function mountWithSelection(extra?: ReactNode) {
      const store = createEditorStore(sampleSchema());

      render(
        <EditorProvider store={store}>
          <button>aside</button>
          {extra}
          <Canvas />
        </EditorProvider>,
      );
      act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));

      return store;
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    describe.each(['{Delete}', '{Backspace}'])('%s', (key) => {
      it.each(covers)(
        'with %s open and the focus inside it, leaves the sheet alone',
        async (_, attributes) => {
          const store = mountWithSelection();

          openOverlay(attributes).querySelector('button')?.focus();
          await userEvent.keyboard(key);
          await settle();
          expect(store.getState().schema.nodes).toHaveLength(4);
          expect(store.getState().canUndo).toBe(false);
        },
      );

      it.each(covers)(
        'with %s open and the focus on the page, leaves the sheet alone',
        async (_, attributes) => {
          const store = mountWithSelection();

          openOverlay(attributes);
          await userEvent.click(screen.getByText('aside'));
          await userEvent.keyboard(key);
          await settle();
          expect(store.getState().schema.nodes).toHaveLength(4);
        },
      );

      it('with the focus on body, leaves the sheet alone', async () => {
        const store = mountWithSelection();

        openOverlay({ role: 'dialog' });
        (document.activeElement as HTMLElement).blur();
        await userEvent.keyboard(key);
        await settle();
        expect(store.getState().schema.nodes).toHaveLength(4);
      });

      it('deletes again once the overlay is closed', async () => {
        const store = mountWithSelection();
        const overlay = openOverlay({ role: 'dialog' });

        await userEvent.keyboard(key);
        await settle();
        expect(store.getState().schema.nodes).toHaveLength(4);
        overlay.remove();
        await userEvent.keyboard(key);
        await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
      });
    });

    it('does not take a decorative aria-hidden inside the page for an overlay', async () => {
      const store = mountWithSelection(<svg aria-hidden="true" />);

      await userEvent.keyboard('{Delete}');
      await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
    });
  });
});

describe('Canvas palette drop', () => {
  it('creates a node of the dropped type, named after its label, at the drop point on the grid', () => {
    const store = mount();

    drop(screen.getByTestId('canvas'), 'queue', { x: 501, y: 453 });
    const { nodes, layout } = store.getState().schema;
    const added = nodes.find((node) => node.type === 'queue');

    expect(added?.name).toBe('Queue');
    expect(layout.nodes[added?.id ?? '']).toEqual({ x: 408, y: 420 });
    expect(nodeElement(added?.id ?? '')).toBeTruthy();
  });

  it.each([
    ['queue', 720, 640],
    ['queue', 613, 508],
    ['queue', 101, 53],
    ['note', 613, 508],
    ['note', 117, 77],
  ])(
    'keeps the centre of a dropped %s within half a grid step of the pointer at (%i, %i)',
    (type, x, y) => {
      const store = mount(
        createEditorStore({
          ...sampleSchema(),
          nodes: [],
          edges: [],
          layout: { nodes: {}, edges: {} },
        }),
      );

      drop(screen.getByTestId('canvas'), type, { x, y });
      const corner = firstNodeCorner(store);
      const height = type === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;

      expect(corner).toBeDefined();
      expect(Math.abs((corner?.x ?? 0) + NODE_WIDTH / 2 - x)).toBeLessThanOrEqual(SNAP_STEP / 2);
      expect(Math.abs((corner?.y ?? 0) + height / 2 - y)).toBeLessThanOrEqual(SNAP_STEP / 2);
      expect(Math.abs((corner?.x ?? 1) % SNAP_STEP)).toBe(0);
      expect(Math.abs((corner?.y ?? 1) % SNAP_STEP)).toBe(0);
    },
  );

  it('moves a node dropped at the corner of the sheet in, one grid step from the edges', () => {
    const store = mount(
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      }),
    );

    drop(screen.getByTestId('canvas'), 'service', { x: 0, y: 0 });
    const { nodes, layout } = store.getState().schema;

    expect(layout.nodes[nodes[0]?.id ?? '']).toEqual({ x: SNAP_STEP, y: SNAP_STEP });
  });

  it('moves a node dropped under the element given as keepClearOf to the nearest place beside it', () => {
    const stamp = document.createElement('div');

    // The sheet is 1000 x 800 in the stub; the stamp lies 16 from its right and bottom edge
    stamp.getBoundingClientRect = () => new DOMRect(680, 700, 304, 84);
    const store = mount(
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      }),
      { keepClearOf: { current: stamp } },
    );

    drop(screen.getByTestId('canvas'), 'gateway', { x: 950, y: 780 });
    const { nodes, layout } = store.getState().schema;

    // The corner the pointer alone gives is (864, 744), clamped to (804, 720): under the stamp, so
    // it goes up above the stamp's margin (700 - 12 - 64 = 624)
    expect(layout.nodes[nodes[0]?.id ?? '']).toEqual({ x: 804, y: 624 });
  });

  it('measures the stamp once for a drop, however long the search for a place is', () => {
    const measure = vi.fn(() => new DOMRect(680, 700, 304, 84));
    const stamp = document.createElement('div');

    stamp.getBoundingClientRect = measure;
    const store = mount(
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      }),
      { keepClearOf: { current: stamp } },
    );

    drop(screen.getByTestId('canvas'), 'gateway', { x: 500, y: 400 });
    measure.mockClear();
    // The place is taken now: the search asks about many places
    drop(screen.getByTestId('canvas'), 'gateway', { x: 500, y: 400 });
    expect(store.getState().schema.nodes).toHaveLength(2);
    expect(measure).toHaveBeenCalledOnce();
  });

  it.each(['', 'teleporter', 'constructor'])('creates nothing for the value "%s"', (value) => {
    const store = mount();

    drop(screen.getByTestId('canvas'), value);
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(store.getState().canUndo).toBe(false);
  });

  it('reports a rejected command and keeps showing the editor state', () => {
    const onCommandRejected = vi.fn();
    const store = mountWith({ onCommandRejected });

    // A drop whose pointer position is not a number cannot become a node
    drop(screen.getByTestId('canvas'), 'queue', { x: Number.NaN, y: 10 });
    expect(onCommandRejected).toHaveBeenCalledOnce();
    expect(onCommandRejected.mock.calls[0]?.[0]).toMatchObject({ code: 'invalid_position' });
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
  });

  it('accepts a dragover of the palette type and ignores any other', () => {
    mount();
    const sheet = screen.getByTestId('canvas');
    const isAccepted = fireEvent.dragOver(sheet, { dataTransfer: dropData('queue') });
    const isOtherAccepted = fireEvent.dragOver(sheet, {
      dataTransfer: { getData: () => '', types: ['text/plain'] },
    });

    // `fireEvent` returns `false` when the default was prevented
    expect(isAccepted).toBe(false);
    expect(isOtherAccepted).toBe(true);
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

  describe('screenToSheet', () => {
    const seen: { api?: CanvasApi } = {};
    const sheetApi = () => seen.api;

    function Probe() {
      const current = useCanvasApi();

      useEffect(() => {
        seen.api = current;
      }, [current]);

      return <button onClick={current.zoomIn}>in</button>;
    }

    const emptySheet = () =>
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      });
    const mountWithProbe = () =>
      render(
        <EditorProvider store={emptySheet()}>
          <CanvasProvider>
            <Canvas />
            <Probe />
          </CanvasProvider>
        </EditorProvider>,
      );

    it('turns a point of the screen into a point of the sheet, snapped to the grid', () => {
      mountWithProbe();
      expect(sheetApi()?.screenToSheet({ x: 101, y: 53 })).toEqual({ x: 96, y: 48 });
      expect(sheetApi()?.screenToSheet({ x: 96, y: 48 })).toEqual({ x: 96, y: 48 });
    });

    it('follows the zoom of the sheet', async () => {
      mountWithProbe();
      const before = sheetApi()?.screenToSheet({ x: 600, y: 480 });

      await userEvent.click(screen.getByText('in'));
      await waitFor(() => expect(sheetApi()?.zoomPercent).toBeGreaterThan(100));
      const after = sheetApi()?.screenToSheet({ x: 600, y: 480 });

      expect(after?.x).toBeLessThan(before?.x ?? 0);
      expect(after?.y).toBeLessThan(before?.y ?? 0);
    });
  });
});

describe('Canvas without connection points', () => {
  const handleElements = () => [...document.querySelectorAll<HTMLElement>('.react-flow__handle')];

  it('shows the connection points by default', () => {
    mount();
    expect(handleElements().length).toBeGreaterThan(0);
    expect(handleElements().filter((element) => element.style.visibility === 'hidden')).toEqual([]);
  });

  it('keeps every connection point out of sight with handles={false}', () => {
    mount(createEditorStore(sampleSchema()), { shouldShowHandles: false });
    expect(handleElements().length).toBeGreaterThan(0);
    expect(handleElements().filter((element) => element.style.visibility !== 'hidden')).toEqual([]);
  });

  it('keeps the nodes and the lines of the edges, which end at the points that are out of sight', () => {
    mount(createEditorStore(sampleSchema()), { shouldShowHandles: false });
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
    expect(screen.getAllByTestId('canvas-edge')).toHaveLength(1);
  });
});

describe('Canvas view mark', () => {
  const mark = () =>
    document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport');

  it('writes the view of the sheet as x,y,zoom on an element of its own', () => {
    mount();
    expect(mark()).toMatch(/^-?[\d.]+,-?[\d.]+,[\d.]+$/);
  });

  it('changes with the zoom, so that a drawn sheet can be told from one that still moves', async () => {
    render(
      <EditorProvider store={createEditorStore(sampleSchema())}>
        <CanvasProvider>
          <Canvas />
          <ZoomButton />
        </CanvasProvider>
      </EditorProvider>,
    );
    const before = mark();

    await userEvent.click(screen.getByText('zoom in'));
    await waitFor(() => expect(mark()).not.toBe(before));
    expect(Number(mark()?.split(',')[2])).toBeGreaterThan(Number(before?.split(',')[2]));
  });
});

function ZoomButton() {
  const api = useCanvasApi();

  return <button onClick={api.zoomIn}>zoom in</button>;
}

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

    // `jsdom` has no resize observer, so the queued fit runs on the first update of the nodes
    act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));
    await waitFor(() => expect(viewportTransform()).not.toBe('translate(0px) scale(1)'));
  });

  it('keeps the view and puts the first node on an empty sheet under the pointer', async () => {
    const store = mount(createEditorStore(emptySchema()));
    const before = viewportTransform();

    drop(screen.getByTestId('canvas'), 'client', { x: 101, y: 53 });
    const { nodes, layout } = store.getState().schema;

    expect(nodes).toHaveLength(1);
    const id = nodes[0]?.id ?? '';

    await waitFor(() => expect(nodeElement(id)).toBeTruthy());
    // A later update of the nodes is what lets a queued fit run
    act(() => store.getState().select({ nodes: [id], edges: [] }));
    act(() => store.getState().select({ nodes: [], edges: [] }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(viewportTransform()).toBe(before);
    expect(layout.nodes[id]).toEqual({ x: 12, y: 24 });
  });
});
