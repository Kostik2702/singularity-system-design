import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditorStore } from '@/editor';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { NODE_HEIGHT, NODE_WIDTH } from '@/canvas/metrics';
import {
  mount,
  edgeElement,
  labelElement,
  nodeElement,
  prepareSheet,
} from '@/canvas/testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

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
