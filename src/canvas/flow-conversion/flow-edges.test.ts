import { Position } from '@xyflow/react';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SpokenNames } from '@/common/types/canvas/flow-conversion/spoken-names';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { i18n, initI18n } from '@/i18n';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { EDGE_RAISE, edgeColor, edgeLabel, labelLayer } from '@/canvas/edge/edge-style';
import { nearestSides, selfLoopGeometry } from '@/canvas/geometry';
import {
  EDGE_DASH,
  EDGE_STROKE,
  EDGE_STROKE_SELECTED,
  NODE_HEIGHT,
  NODE_WIDTH,
  SELF_LOOP_REACH,
} from '@/canvas/metrics';
import { createFlowEdges, FLOW_EDGE_TYPE, LOOP_EDGE_TYPE, toFlowEdges } from './flow-edges';
import { currentLanguage } from './spoken-names';

const none = new Set<string>();

beforeAll(() => {
  initI18n('en');
});

function schemaWithEdge(edge: Record<string, unknown>): SchemaFile {
  const schema = sampleSchema();

  schema.edges = [{ id: 'e_x', from: { node: 'n_ui' }, to: { node: 'n_ext' }, ...edge } as never];

  return schema;
}

function only(edge: Record<string, unknown>, selected = false) {
  const [flow] = toFlowEdges(
    schemaWithEdge({ type: 'http', ...edge }),
    new Set(selected ? ['e_x'] : []),
  );

  if (flow === undefined) {
    throw new Error('no edge');
  }

  return flow;
}

describe('toFlowEdges: the line of every type', () => {
  // Written out by hand from the spec (docs/concept-and-poc-plan.md section 7), not read from the registry
  const TYPES = [
    { type: 'http', label: 'HTTP', line: 'solid', arrows: 'end' },
    { type: 'websocket', label: 'WebSocket', line: 'solid', arrows: 'both' },
    { type: 'grpc', label: 'gRPC', line: 'solid', arrows: 'end' },
    { type: 'async', label: 'Async', line: 'dashed', arrows: 'end' },
    { type: 'data', label: 'Data', line: 'solid', arrows: 'end' },
    { type: 'generic', label: 'Generic', line: 'solid', arrows: 'end' },
  ];

  for (const { type, label, line, arrows } of TYPES) {
    it(`${type}: label ${label}, ${line} line, arrow at ${arrows}`, () => {
      const flow = only({ type });

      expect(flow.data?.label).toBe(label);
      expect(flow.style?.strokeDasharray).toBe(line === 'dashed' ? EDGE_DASH : undefined);
      expect(flow.markerEnd).toMatchObject({ type: 'arrowclosed' });

      if (arrows === 'both') {
        expect(flow.markerStart).toMatchObject({ type: 'arrowclosed' });
      } else {
        expect(flow.markerStart).toBeUndefined();
      }
    });
  }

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
    expect(flow.ariaLabel).toBe('Edge Events from Chat UI to Payments');
    expect(flow.data).toEqual({ typeKey: 'async', label: 'Events' });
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

    expect(edges.map((edge) => [edge.id, edge.source, edge.target])).toEqual([
      ['e_1', 'n_ui', 'n_ext'],
      ['e_2', 'n_ext', 'n_ui'],
    ]);
    expect(edges.map((edge) => edge.domAttributes)).toEqual([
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

    if (plain === undefined || picked === undefined) {
      throw new Error('no edge');
    }

    expect([plain.selected, picked.selected]).toEqual([false, true]);
    expect(picked.domAttributes).toMatchObject({ 'data-selected': 'true' });
    expect(picked.style?.stroke).toBe('var(--color-accent)');
    expect(picked.style?.strokeWidth).toBe(EDGE_STROKE_SELECTED);
    expect(picked.markerEnd).toMatchObject({ color: 'var(--color-accent)' });
    expect(plain.style?.stroke).toBe('var(--color-edge)');
    expect(plain.style?.stroke).not.toBe(picked.style?.stroke);
  });

  describe('the layer of names', () => {
    // `n_ui` -`e_1`-> `n_ext`, `n_ext` -`e_2`-> `n_odd`; `n_note` has no edge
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

    const layer = (selectedIds: string[], selectedNodeIds: string[] = []) =>
      labelLayer(twoEdges(), new Set(selectedIds), new Set(selectedNodeIds));

    it('is not raised while nothing is selected', () => {
      expect(layer([])).toBe(0);
    });

    it('lies over the selected edge', () => {
      expect(layer(['e_2'])).toBe(EDGE_RAISE);
    });

    it('lies over the edges that run to a selected node, and not for a node without an edge', () => {
      expect(layer([], ['n_odd'])).toBe(EDGE_RAISE);
      expect(layer([], ['n_note', 'ghost'])).toBe(0);
    });

    it('lies over a selected edge that runs to a selected node, which React Flow raises twice', () => {
      expect(layer(['e_1'], ['n_ui'])).toBe(2 * EDGE_RAISE);
    });

    it('is the height of the highest line, not the sum over the edges', () => {
      expect(layer(['e_1', 'e_2'], ['n_ext'])).toBe(2 * EDGE_RAISE);
      expect(layer(['e_1', 'e_2'])).toBe(EDGE_RAISE);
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

  it('reads the waypoints of the layout into the edge, and does not change the schema', () => {
    const schema = sampleSchema();

    schema.layout.edges['e_1'] = { waypoints: [{ x: 5, y: 5 }] };
    const before = structuredClone(schema);
    const [withPoints] = toFlowEdges(schema, none);

    expect(schema).toEqual(before);
    expect(withPoints?.data?.waypoints).toEqual([{ x: 5, y: 5 }]);
    expect(withPoints?.type).toBe(FLOW_EDGE_TYPE);
  });

  it('leaves an edge without waypoints as it was: no key in its data', () => {
    const schema = sampleSchema();

    schema.layout.edges['e_1'] = { waypoints: [] };
    const [empty] = toFlowEdges(schema, none);

    expect(Object.keys(empty?.data ?? {})).toEqual(['typeKey', 'label']);
    expect(empty).toEqual(toFlowEdges(sampleSchema(), none)[0]);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty'])(
    'reads the layout of an edge called %s by its own key only',
    (id) => {
      const schema = sampleSchema();

      schema.edges.push({ id, type: 'http', from: { node: 'n_ui' }, to: { node: 'n_ext' } });
      const drawn = () => toFlowEdges(schema, none).find((edge) => edge.id === id);

      expect(drawn()?.data?.waypoints).toBeUndefined();
      // A raw `edges[id]` finds nothing on a built-in key (a function has no `waypoints`), so only an
      // inherited entry that carries bends tells a raw read from an own-key one
      Object.setPrototypeOf(schema.layout.edges, { [id]: { waypoints: [{ x: 9, y: 9 }] } });
      expect(drawn()?.data?.waypoints).toBeUndefined();
      schema.layout.edges[id] = { waypoints: [{ x: 5, y: 5 }] };
      expect(drawn()?.data?.waypoints).toEqual([{ x: 5, y: 5 }]);
    },
  );

  it('does not give a self-loop any waypoints', () => {
    const schema = schemaWithEdge({ to: { node: 'n_ui' } });

    schema.layout.edges['e_x'] = { waypoints: [{ x: 5, y: 5 }] };
    const [loop] = toFlowEdges(schema, none);

    expect(loop?.type).toBe(LOOP_EDGE_TYPE);
    expect(loop?.data?.waypoints).toBeUndefined();
  });

  describe('the cache with waypoints', () => {
    it('reuses an edge whose waypoints are equal by value, and remakes one whose waypoints moved', () => {
      const flow = createFlowEdges();
      const schema = sampleSchema();

      schema.layout.edges['e_1'] = { waypoints: [{ x: 5, y: 5 }] };
      const first = flow(schema, none);
      const copy = sampleSchema();

      copy.layout.edges['e_1'] = { waypoints: [{ x: 5, y: 5 }] };
      expect(flow(copy, none)).toBe(first);
      copy.layout.edges['e_1'] = { waypoints: [{ x: 5, y: 6 }] };
      const moved = flow(copy, none);

      expect(moved).not.toBe(first);
      expect(moved[0]?.data?.waypoints).toEqual([{ x: 5, y: 6 }]);
      expect(moved.slice(1)).toEqual(first.slice(1));
      expect(moved[1]).toBe(first[1]);
    });

    it('does not remake an edge without waypoints when another edge gets some', () => {
      const flow = createFlowEdges();
      const first = flow(sampleSchema(), none);
      const schema = sampleSchema();

      schema.layout.edges['e_1'] = { waypoints: [{ x: 5, y: 5 }] };
      const next = flow(schema, none);

      expect(next[0]).not.toBe(first[0]);
      expect(next[1]).toBe(first[1]);
    });
  });
});

describe('nearestSides', () => {
  const at = (x: number, y: number) => ({ x, y });

  it.each([
    [
      'target to the right',
      { from: at(0, 0), to: at(240, 0), source: Position.Right, target: Position.Left },
    ],
    [
      'target to the left',
      { from: at(240, 0), to: at(0, 0), source: Position.Left, target: Position.Right },
    ],
    [
      'target below',
      { from: at(0, 0), to: at(0, 120), source: Position.Bottom, target: Position.Top },
    ],
    [
      'target above',
      { from: at(0, 120), to: at(0, 0), source: Position.Top, target: Position.Bottom },
    ],
    [
      'the gap is the same on both axes: side by side',
      { from: at(0, 0), to: at(240, 120), source: Position.Right, target: Position.Left },
    ],
    [
      'nodes overlap horizontally: stacked',
      { from: at(0, 0), to: at(150, 100), source: Position.Bottom, target: Position.Top },
    ],
    [
      'more apart vertically',
      {
        from: at(0, 0),
        to: at(NODE_WIDTH + 12, NODE_HEIGHT + 96),
        source: Position.Bottom,
        target: Position.Top,
      },
    ],
    [
      'the same place (an edge the editor never creates)',
      { from: at(0, 0), to: at(0, 0), source: Position.Bottom, target: Position.Top },
    ],
  ])('%s', (_what, { from, to, source, target }) => {
    expect(nearestSides(from, to)).toEqual({ source, target });
  });

  it('is put on the flow edge, and follows a node that is being dragged', () => {
    const schema = sampleSchema();
    const [rest] = toFlowEdges(schema, none);

    expect([rest?.sourceHandle, rest?.targetHandle]).toEqual(['right', 'left']);
    const [dragged] = toFlowEdges(schema, none, {
      dragged: new Map([['n_ext', { x: 0, y: 240 }]]),
    });

    expect([dragged?.sourceHandle, dragged?.targetHandle]).toEqual(['bottom', 'top']);
  });
});

describe('an edge from a node to itself', () => {
  const loop = (edge: Record<string, unknown> = {}, selectedIds: string[] = []) => {
    const schema = schemaWithEdge({
      type: 'async',
      from: { node: 'n_ui' },
      to: { node: 'n_ui' },
      ...edge,
    });
    const [flow] = toFlowEdges(schema, new Set(selectedIds));

    if (flow === undefined) {
      throw new Error('no edge');
    }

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
    expect(flow.ariaLabel).toBe('Edge Retry from Chat UI to Chat UI');
    expect(flow.style?.strokeDasharray).toBe(EDGE_DASH);
    expect(flow.markerEnd).toMatchObject({ type: 'arrowclosed' });
    expect(loop({}, ['e_x']).style?.stroke).toBe('var(--color-accent)');
    expect(loop({}, ['e_x']).domAttributes).toMatchObject({ 'data-selected': 'true' });
  });

  it('does not change the kind of an edge between two different nodes', () => {
    expect(only({}).type).toBe(FLOW_EDGE_TYPE);
  });
});

describe('selfLoopGeometry', () => {
  // The right side and the top side of a node at the origin: where the connection points are
  const start = { x: NODE_WIDTH, y: NODE_HEIGHT / 2 };
  const end = { x: NODE_WIDTH / 2, y: 0 };

  function corners(path: string): number[][] {
    const numbers = (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    const pairs: number[][] = [];

    for (const [i, coordinate] of numbers.entries()) {
      if (i % 2 === 0) {
        pairs.push([coordinate]);
      } else {
        pairs[pairs.length - 1]?.push(coordinate);
      }
    }

    return pairs;
  }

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

/** The spoken names in one language, as the sheet makes them. */
function spokenIn(language: 'en' | 'ru' | 'uk'): SpokenNames {
  const t = i18n.getFixedT(language);

  return {
    node: (name) => t('editor.canvas.node', { name }),
    edge: (name, source, target) =>
      name === undefined
        ? t('editor.canvas.edgeUnnamed', { source, target })
        : t('editor.canvas.edge', { name, source, target }),
  };
}

describe('the spoken name of an edge', () => {
  it('names the kind of object, the edge and its two ends', () => {
    expect(only({ name: 'Orders' }).ariaLabel).toBe('Edge Orders from Chat UI to Payments');
  });

  it.each([undefined, '', '   '])('without a name (%j) names the kind and the ends', (name) => {
    // The label of the type is no name: the edge is not called "HTTP"
    expect(only({ name }).ariaLabel).toBe('Edge from Chat UI to Payments');
  });

  it('speaks the id of an end that has no node', () => {
    const schema = schemaWithEdge({ type: 'http', to: { node: 'n_gone' } });

    expect(toFlowEdges(schema, none)[0]?.ariaLabel).toBe('Edge from Chat UI to n_gone');
  });

  it('is in the language it is made in', () => {
    const schema = schemaWithEdge({ type: 'http', name: 'Orders' });
    const named = (language: 'ru' | 'uk', edgeName?: string) => {
      const edge = schemaWithEdge({ type: 'http', name: edgeName });

      return createFlowEdges(spokenIn(language))(edge, none)[0]?.ariaLabel;
    };

    expect(createFlowEdges(spokenIn('ru'))(schema, none)[0]?.ariaLabel).toBe(
      'Связь Orders от Chat UI к Payments',
    );
    expect(named('ru')).toBe('Связь от Chat UI к Payments');
    expect(named('uk', 'Orders')).toBe('Зв’язок Orders від Chat UI до Payments');
    expect(named('uk')).toBe('Зв’язок від Chat UI до Payments');
  });

  it('follows the name of an end: renaming a node makes its edges anew, and only those', () => {
    const edges = createFlowEdges(currentLanguage);
    const schema = sampleSchema();

    schema.edges.push({ id: 'e_2', type: 'http', from: { node: 'n_note' }, to: { node: 'n_odd' } });
    const before = edges(schema, none);
    const renamed = {
      ...schema,
      nodes: schema.nodes.map((node) => (node.id === 'n_ui' ? { ...node, name: 'Web' } : node)),
    };
    const after = edges(renamed, none);

    expect(after[0]?.ariaLabel).toBe('Edge from Web to Payments');
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });

  it('is not made anew while the language stays the same', () => {
    const edges = createFlowEdges(spokenIn('ru'));
    const schema = sampleSchema();

    expect(edges(schema, none)).toBe(edges(schema, none));
  });
});
