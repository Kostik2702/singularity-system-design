import { Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../model';
import { sampleSchema } from './fixtures';
import {
  EDGE_RAISE,
  FLOW_EDGE_TYPE,
  LOOP_EDGE_TYPE,
  edgeColor,
  edgeLabel,
  nearestSides,
  selfLoopGeometry,
  toFlowEdges,
} from './flow-edges';
import {
  EDGE_DASH,
  EDGE_STROKE,
  EDGE_STROKE_SELECTED,
  NODE_HEIGHT,
  NODE_WIDTH,
  SELF_LOOP_REACH,
} from './metrics';

const none = new Set<string>();

function schemaWithEdge(edge: Record<string, unknown>): SchemaFile {
  const schema = sampleSchema();
  schema.edges = [{ id: 'e_x', from: { node: 'n_ui' }, to: { node: 'n_ext' }, ...edge } as never];
  return schema;
}

const only = (edge: Record<string, unknown>, selected = false) => {
  const [flow] = toFlowEdges(
    schemaWithEdge({ type: 'http', ...edge }),
    new Set(selected ? ['e_x'] : []),
  );
  if (flow === undefined) throw new Error('no edge');
  return flow;
};

describe('toFlowEdges: the line of every type', () => {
  // written out by hand from the spec (docs/concept-and-poc-plan.md section 7), not read from the registry
  it.each([
    ['http', 'HTTP', 'solid', 'end'],
    ['websocket', 'WebSocket', 'solid', 'both'],
    ['grpc', 'gRPC', 'solid', 'end'],
    ['async', 'Async', 'dashed', 'end'],
    ['data', 'Data', 'solid', 'end'],
    ['generic', 'Generic', 'solid', 'end'],
  ])('%s: label %s, %s line, arrow at %s', (type, label, line, arrows) => {
    const flow = only({ type });
    expect(flow.data?.label).toBe(label);
    expect(flow.style?.strokeDasharray).toBe(line === 'dashed' ? EDGE_DASH : undefined);
    expect(flow.markerEnd).toMatchObject({ type: 'arrowclosed' });
    if (arrows === 'both') expect(flow.markerStart).toMatchObject({ type: 'arrowclosed' });
    else expect(flow.markerStart).toBeUndefined();
  });

  it('draws an unknown type as a solid line with an arrow at the end, labelled with its key', () => {
    const flow = only({ type: 'carrier-pigeon' });
    expect(flow.data?.label).toBe('carrier-pigeon');
    expect(flow.style?.strokeDasharray).toBeUndefined();
    expect(flow.markerEnd).toBeDefined();
    expect(flow.markerStart).toBeUndefined();
    expect(flow.domAttributes).toMatchObject({ 'data-edge-type': 'carrier-pigeon' });
  });

  it('does not take an inherited property name for a known type', () => {
    const flow = only({ type: 'constructor' });
    expect(flow.data?.label).toBe('constructor');
    expect(flow.style?.strokeDasharray).toBeUndefined();
  });

  it('is an orthogonal line with the colours of the tokens only', () => {
    const flow = only({});
    expect(flow.type).toBe(FLOW_EDGE_TYPE);
    expect(FLOW_EDGE_TYPE).toBe('smoothstep');
    expect(flow.style?.stroke).toBe('var(--color-edge)');
    expect(flow.markerEnd).toMatchObject({ color: 'var(--color-edge)' });
    expect(flow.style?.strokeWidth).toBe(EDGE_STROKE);
  });
});

describe('edgeLabel', () => {
  it('is the name of the edge when it has one', () => {
    expect(
      edgeLabel({ id: 'e', type: 'http', name: 'Orders', from: { node: 'a' }, to: { node: 'b' } }),
    ).toBe('Orders');
    expect(only({ name: 'Orders' }).data?.label).toBe('Orders');
  });

  it.each([
    ['no name', undefined],
    ['an empty name', ''],
    ['a blank name', '   '],
  ])('is the label of the type for %s', (_what, name) => {
    expect(only({ type: 'grpc', name }).data?.label).toBe('gRPC');
  });

  it('keeps the name as it is written, also when it looks like a type', () => {
    expect(only({ type: 'http', name: 'grpc' }).data?.label).toBe('grpc');
  });

  it('is put on the flow edge as the text of the line and for assistive technology', () => {
    const flow = only({ type: 'async', name: 'Events' });
    expect(flow.data?.label).toBe('Events');
    expect(flow.ariaLabel).toBe('Events');
    expect(flow.data).toEqual({ typeKey: 'async', label: 'Events', labelLayer: 0 });
  });

  it('is not drawn by React Flow inside the edge: the layer of names draws it over all the lines', () => {
    const flow = only({ type: 'async', name: 'Events' });
    for (const field of [
      'label',
      'labelStyle',
      'labelShowBg',
      'labelBgStyle',
      'labelBgPadding',
      'labelBgBorderRadius',
    ]) {
      expect(flow).not.toHaveProperty(field);
    }
  });
});

describe('toFlowEdges: test contract and selection', () => {
  it('maps every schema edge, in order, to the nodes it joins, with the attributes the tests find it by', () => {
    const schema = sampleSchema();
    schema.edges.push({ id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_ui' } });
    const edges = toFlowEdges(schema, none);
    expect(edges.map((e) => [e.id, e.source, e.target])).toEqual([
      ['e_1', 'n_ui', 'n_ext'],
      ['e_2', 'n_ext', 'n_ui'],
    ]);
    expect(edges.map((e) => e.domAttributes)).toEqual([
      {
        'data-testid': 'canvas-edge',
        'data-edge-id': 'e_1',
        'data-edge-type': 'http',
        'data-selected': 'false',
      },
      {
        'data-testid': 'canvas-edge',
        'data-edge-id': 'e_2',
        'data-edge-type': 'async',
        'data-selected': 'false',
      },
    ]);
  });

  it('marks exactly the selected ids, and draws a selected one differently', () => {
    const schema = sampleSchema();
    schema.edges.push({ id: 'e_2', type: 'http', from: { node: 'n_ext' }, to: { node: 'n_ui' } });
    const [plain, picked] = toFlowEdges(schema, new Set(['e_2', 'ghost']));
    expect([plain?.selected, picked?.selected]).toEqual([false, true]);
    expect(picked?.domAttributes).toMatchObject({ 'data-selected': 'true' });
    expect(picked?.style?.stroke).toBe('var(--color-accent)');
    expect(picked?.style?.strokeWidth).toBe(EDGE_STROKE_SELECTED);
    expect(picked?.markerEnd).toMatchObject({ color: 'var(--color-accent)' });
    expect(plain?.style?.stroke).toBe('var(--color-edge)');
    expect(plain?.style?.stroke).not.toBe(picked?.style?.stroke);
  });

  describe('the layer of names', () => {
    // n_ui -e_1-> n_ext, n_ext -e_2-> n_odd; n_note has no edge
    const twoEdges = () => {
      const schema = sampleSchema();
      schema.edges.push({
        id: 'e_2',
        type: 'http',
        from: { node: 'n_ext' },
        to: { node: 'n_odd' },
      });
      return schema;
    };
    const layers = (edges: ReturnType<typeof toFlowEdges>) => edges.map((e) => e.data?.labelLayer);

    it('is not raised while nothing is selected', () => {
      expect(layers(toFlowEdges(twoEdges(), none))).toEqual([0, 0]);
    });

    it('lies over the selected edge, and the same for every edge, not only for the selected one', () => {
      expect(layers(toFlowEdges(twoEdges(), new Set(['e_2'])))).toEqual([EDGE_RAISE, EDGE_RAISE]);
    });

    it('lies over the edges that run to a selected node, and not for a node without an edge', () => {
      expect(layers(toFlowEdges(twoEdges(), none, new Map(), new Set(['n_odd'])))).toEqual([
        EDGE_RAISE,
        EDGE_RAISE,
      ]);
      expect(
        layers(toFlowEdges(twoEdges(), none, new Map(), new Set(['n_note', 'ghost']))),
      ).toEqual([0, 0]);
    });

    it('lies over a selected edge that runs to a selected node, which React Flow raises twice', () => {
      expect(
        layers(toFlowEdges(twoEdges(), new Set(['e_1']), new Map(), new Set(['n_ui']))),
      ).toEqual([2 * EDGE_RAISE, 2 * EDGE_RAISE]);
    });

    it('has the colour of the line for the frame of the name: accent only for a selected edge', () => {
      expect(edgeColor(true)).toBe('var(--color-accent)');
      expect(edgeColor(false)).toBe('var(--color-edge)');
    });
  });

  it('returns an empty list for a schema without edges', () => {
    const schema = sampleSchema();
    schema.edges = [];
    expect(toFlowEdges(schema, none)).toEqual([]);
  });

  it('does not read or change the waypoints of the layout', () => {
    const schema = sampleSchema();
    schema.layout.edges['e_1'] = { waypoints: [{ x: 5, y: 5 }] };
    const before = structuredClone(schema);
    const [withPoints] = toFlowEdges(schema, none);
    expect(schema).toEqual(before);
    expect(toFlowEdges(sampleSchema(), none)[0]).toEqual(withPoints);
  });
});

describe('nearestSides', () => {
  const at = (x: number, y: number) => ({ x, y });
  it.each([
    ['target to the right', at(0, 0), at(240, 0), Position.Right, Position.Left],
    ['target to the left', at(240, 0), at(0, 0), Position.Left, Position.Right],
    ['target below', at(0, 0), at(0, 120), Position.Bottom, Position.Top],
    ['target above', at(0, 120), at(0, 0), Position.Top, Position.Bottom],
    [
      'the gap is the same on both axes: side by side',
      at(0, 0),
      at(240, 120),
      Position.Right,
      Position.Left,
    ],
    ['nodes overlap horizontally: stacked', at(0, 0), at(150, 100), Position.Bottom, Position.Top],
    [
      'more apart vertically',
      at(0, 0),
      at(NODE_WIDTH + 12, NODE_HEIGHT + 96),
      Position.Bottom,
      Position.Top,
    ],
    [
      'the same place (an edge the editor never creates)',
      at(0, 0),
      at(0, 0),
      Position.Bottom,
      Position.Top,
    ],
  ])('%s', (_what, from, to, source, target) => {
    expect(nearestSides(from, to)).toEqual({ source, target });
  });

  it('is put on the flow edge, and follows a node that is being dragged', () => {
    const schema = sampleSchema();
    const [rest] = toFlowEdges(schema, none);
    expect([rest?.sourceHandle, rest?.targetHandle]).toEqual(['right', 'left']);
    const [dragged] = toFlowEdges(schema, none, new Map([['n_ext', { x: 0, y: 240 }]]));
    expect([dragged?.sourceHandle, dragged?.targetHandle]).toEqual(['bottom', 'top']);
  });
});

describe('an edge from a node to itself', () => {
  const loop = (edge: Record<string, unknown> = {}, selected = false) => {
    const schema = schemaWithEdge({
      type: 'async',
      from: { node: 'n_ui' },
      to: { node: 'n_ui' },
      ...edge,
    });
    const [flow] = toFlowEdges(schema, new Set(selected ? ['e_x'] : []));
    if (flow === undefined) throw new Error('no edge');
    return flow;
  };

  it('is its own kind of line, from the right side of the node to its top side', () => {
    const flow = loop();
    expect(flow.type).toBe(LOOP_EDGE_TYPE);
    expect([flow.source, flow.target]).toEqual(['n_ui', 'n_ui']);
    expect([flow.sourceHandle, flow.targetHandle]).toEqual(['right', 'top']);
  });

  it('keeps everything an ordinary edge has: attributes, label, dash, arrow, selection colour', () => {
    const flow = loop({ name: 'Retry' });
    expect(flow.domAttributes).toEqual({
      'data-testid': 'canvas-edge',
      'data-edge-id': 'e_x',
      'data-edge-type': 'async',
      'data-selected': 'false',
    });
    expect(flow.data?.label).toBe('Retry');
    expect(flow.ariaLabel).toBe('Retry');
    expect(flow.style?.strokeDasharray).toBe(EDGE_DASH);
    expect(flow.markerEnd).toMatchObject({ type: 'arrowclosed' });
    expect(loop({}, true).style?.stroke).toBe('var(--color-accent)');
    expect(loop({}, true).domAttributes).toMatchObject({ 'data-selected': 'true' });
  });

  it('does not change the kind of an edge between two different nodes', () => {
    expect(only({}).type).toBe(FLOW_EDGE_TYPE);
  });
});

describe('selfLoopGeometry', () => {
  // the right side and the top side of a node at the origin: where the connection points are
  const start = { x: NODE_WIDTH, y: NODE_HEIGHT / 2 };
  const end = { x: NODE_WIDTH / 2, y: 0 };
  const corners = (path: string) =>
    (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number).reduce<number[][]>((pairs, n, i) => {
      if (i % 2 === 0) pairs.push([n]);
      else pairs[pairs.length - 1]?.push(n);
      return pairs;
    }, []);

  it('starts at the right side and ends at the top side', () => {
    const { path } = selfLoopGeometry(start, end);
    const points = corners(path);
    expect(points[0]).toEqual([start.x, start.y]);
    expect(points[points.length - 1]).toEqual([end.x, end.y]);
  });

  it('goes out of the node: right of it and above it by the reach, and comes back', () => {
    const points = corners(selfLoopGeometry(start, end).path);
    const xs = points.map(([x]) => x ?? 0);
    const ys = points.map(([, y]) => y ?? 0);
    expect(Math.max(...xs)).toBe(NODE_WIDTH + SELF_LOOP_REACH);
    expect(Math.min(...ys)).toBe(-SELF_LOOP_REACH);
    expect(SELF_LOOP_REACH).toBeGreaterThan(0);
  });

  it('puts the name on the upper stretch, outside the node, between the two ends of that stretch', () => {
    const { labelX, labelY } = selfLoopGeometry(start, end);
    expect(labelY).toBe(-SELF_LOOP_REACH);
    expect(labelX).toBeGreaterThan(end.x);
    expect(labelX).toBeLessThan(NODE_WIDTH + SELF_LOOP_REACH);
  });
});
