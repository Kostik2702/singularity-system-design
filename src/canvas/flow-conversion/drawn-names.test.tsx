import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditorStore, EditorProvider } from '@/editor';
import { setLanguage } from '@/i18n';
import { Canvas } from '@/canvas/canvas';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { EDGE_RAISE } from '@/canvas/edge/edge-style';
import {
  mount,
  edgeElement,
  labelElement,
  nodeElement,
  prepareSheet,
} from '@/canvas/testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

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
