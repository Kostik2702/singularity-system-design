import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditorStore, EditorProvider } from '@/editor';
import { darkTokens } from '@/ui/tokens/read-tokens';
import { Canvas } from '@/canvas/canvas';
import { CanvasProvider, useCanvasApi } from '@/canvas/canvas-api';
import { sampleSchema } from '@/canvas/testing/fixtures';
import {
  mount,
  mountWith,
  edgeElement,
  nodeElement,
  drop,
  prepareSheet,
} from '@/canvas/testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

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
