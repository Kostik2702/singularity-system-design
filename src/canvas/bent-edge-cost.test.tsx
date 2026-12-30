import { act, cleanup, createEvent, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PathAnchor } from '@/common/types/canvas/edge-path';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import * as edgePath from './edge-path';
import { handleAnchor, layoutPosition, nearestSides } from './geometry';
import { mountSheet, stubSheetDom } from './fixtures-dom';

/** Called at the start of every search, before it runs: what the sheet looks like at that moment. */
const probe = vi.hoisted(() => ({
  onSearch: null as (() => void) | null,
  onSmooth: null as (() => void) | null,
}));

vi.mock('@xyflow/react', async (original) => {
  const actual = await original<typeof import('@xyflow/react')>();

  return {
    ...actual,
    getSmoothStepPath: vi.fn((...args: Parameters<typeof actual.getSmoothStepPath>) => {
      probe.onSmooth?.();

      return actual.getSmoothStepPath(...args);
    }),
  };
});

vi.mock('./edge-path', async (original) => {
  const actual = await original<typeof import('./edge-path')>();

  return {
    ...actual,
    orthogonalPath: vi.fn((...args: Parameters<typeof actual.orthogonalPath>) => {
      probe.onSearch?.();

      return actual.orthogonalPath(...args);
    }),
  };
});

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

beforeEach(() => {
  vi.mocked(edgePath.orthogonalPath).mockClear();
  probe.onSearch = null;
  probe.onSmooth = null;
});
afterEach(cleanup);

const COLUMNS = 25;
const NODES = 500;
const STEP_X = 216;
const STEP_Y = 172;
const NODE_WIDTH = 184;
const NODE_HEIGHT = 64;
const SWING = 24;

function corner(i: number) {
  return {
    x: 72 + (i % COLUMNS) * STEP_X,
    y: 96 + Math.floor(i / COLUMNS) * STEP_Y,
  };
}

function pad(index: number) {
  return String(index).padStart(3, '0');
}

/**
 * The sheet of tests/fixtures/performance/big-500-700-bends: 500 nodes in a 25 x 20 grid, 700 edges
 * between neighbours, every second one with 2 to 4 bends zig-zagging 24 px off the straight way
 * between the handles, so that the bends make a line the router has to look for (350 of them).
 */
function bigBentSchema(): SchemaFile {
  const schema = blankSchema({ id: 'sch_big500b', name: 'Big 500/700 with bends' });
  const pairs: [number, number][] = [];

  for (let i = 0; i < NODES; i++) {
    if (i % COLUMNS !== COLUMNS - 1) {
      pairs.push([i, i + 1]);
    }
  }

  for (let i = 0; i + COLUMNS < NODES && pairs.length < 700; i++) {
    pairs.push([i, i + COLUMNS]);
  }

  for (let i = 0; i < NODES; i++) {
    schema.nodes.push({ id: `n_${pad(i)}`, type: 'service', name: `Node ${pad(i)}` });
    schema.layout.nodes[`n_${pad(i)}`] = corner(i);
  }

  pairs.forEach(([fromIndex, toIndex], position) => {
    const id = `e_${pad(position)}`;

    schema.edges.push({
      id,
      type: 'http',
      from: { node: `n_${pad(fromIndex)}` },
      to: { node: `n_${pad(toIndex)}` },
    });
    const waypoints: { x: number; y: number }[] = [];

    if (position % 2 === 0) {
      const count = 2 + ((position / 2) % 3);
      const from = corner(fromIndex);
      const to = corner(toIndex);
      const horizontal = toIndex === fromIndex + 1;

      for (let step = 1; step <= count; step++) {
        const ratio = step / (count + 1);
        const swing = step % 2 === 1 ? -SWING : SWING;

        waypoints.push(
          horizontal
            ? {
                x: Math.round(from.x + NODE_WIDTH + (to.x - from.x - NODE_WIDTH) * ratio),
                y: from.y + NODE_HEIGHT / 2 + swing,
              }
            : {
                x: from.x + NODE_WIDTH / 2 + swing,
                y: Math.round(from.y + NODE_HEIGHT + (to.y - from.y - NODE_HEIGHT) * ratio),
              },
        );
      }
    }

    schema.layout.edges[id] = { waypoints };
  });

  return schema;
}

function calls() {
  return vi.mocked(edgePath.orthogonalPath).mock.calls.length;
}

function handleAt(index: number) {
  return screen.getAllByTestId('canvas-waypoint')[index] as unknown as SVGGElement;
}

function client(point: { x: number; y: number }) {
  const [x = 0, y = 0, zoom = 1] = (
    document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
  )
    .split(',')
    .map(Number);

  return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
}

function lineOf(id: string) {
  return document
    .querySelector(`[data-testid=canvas-edge][data-edge-id="${id}"] path.react-flow__edge-path`)!
    .getAttribute('d');
}

/** Where the line of an edge starts and ends, from the corners the nodes are at (the layout, unless `corners` says otherwise). */
function anchorsOf(schema: SchemaFile, id: string, corners: ReadonlyMap<string, Point>) {
  const edge = schema.edges.find((schemaEdge) => schemaEdge.id === id)!;
  const from = corners.get(edge.from.node) ?? layoutPosition(schema, edge.from.node);
  const to = corners.get(edge.to.node) ?? layoutPosition(schema, edge.to.node);
  const sides = nearestSides(from, to);

  return { source: handleAnchor(from, sides.source), target: handleAnchor(to, sides.target) };
}

/**
 * The corners of the line the sheet drew through bends before there was a search, worked out here from
 * the rules of the plain line alone (and not by `plainPath`, so that the code under test is not its own
 * oracle): the first leg leaves the handle along its side, the last arrives along the side of the target
 * handle, a leg between two bends turns first at a right angle to the one before it; repeated points and
 * points on a straight run in one direction are dropped, a point where the line turns back stays.
 */
function oldRoute(source: PathAnchor, target: PathAnchor, bends: readonly Point[]): Point[] {
  const stops: Point[] = [source, ...bends, target];
  const alongX = (side: PathAnchor['side']) => side === 'left' || side === 'right';
  const raw: Point[] = [{ x: source.x, y: source.y }];
  let lastWasHorizontal = alongX(source.side);

  for (let i = 1; i < stops.length; i++) {
    const start = stops[i - 1]!;
    const end = stops[i]!;

    if (start.x !== end.x && start.y !== end.y) {
      const firstTurn = () => {
        if (i === stops.length - 1) {
          return !alongX(target.side);
        }

        if (i === 1) {
          return alongX(source.side);
        }

        return !lastWasHorizontal;
      };

      const horizontalFirst = firstTurn();

      raw.push(horizontalFirst ? { x: end.x, y: start.y } : { x: start.x, y: end.y });
      lastWasHorizontal = !horizontalFirst;
    } else if (start.y === end.y && start.x !== end.x) {
      lastWasHorizontal = true;
    } else if (start.x === end.x && start.y !== end.y) {
      lastWasHorizontal = false;
    }

    raw.push({ x: end.x, y: end.y });
  }

  const distinct = raw.filter(
    (point, i) => i === 0 || point.x !== raw[i - 1]!.x || point.y !== raw[i - 1]!.y,
  );

  return distinct.filter((point, i) => {
    const previous = distinct[i - 1];
    const next = distinct[i + 1];

    if (previous === undefined || next === undefined) {
      return true;
    }

    const straightX =
      previous.x === point.x &&
      point.x === next.x &&
      (point.y - previous.y) * (next.y - point.y) > 0;
    const straightY =
      previous.y === point.y &&
      point.y === next.y &&
      (point.x - previous.x) * (next.x - point.x) > 0;

    return !straightX && !straightY;
  });
}

/** The corners of a drawn `pathData`: the ends and, for each rounded corner, the point the curve is pulled to. */
function cornersOf(pathData: string | null): Point[] {
  const commands = [...(pathData ?? '').matchAll(/([MLQ])((?:\s+-?[\d.]+)+)/g)].map((match) => ({
    kind: match[1],
    n: match[2]!.trim().split(/\s+/).map(Number),
  }));
  const out: Point[] = [];

  commands.forEach((command, i) => {
    // an `L` that runs into a `Q` is the stretch before a rounded corner, not a corner
    if (command.kind === 'L' && commands[i + 1]?.kind === 'Q') {
      return;
    }

    out.push({ x: command.n[0]!, y: command.n[1]! });
  });

  return out;
}

/** The line an edge is drawn with while a bend or an end of it is moving, as it must be by the plain rules. */
function plainCorners(
  schema: SchemaFile,
  id: string,
  corners: ReadonlyMap<string, Point> = new Map(),
) {
  const { source, target } = anchorsOf(schema, id, corners);

  return oldRoute(source, target, schema.layout.edges[id]!.waypoints);
}

/** The edges of a node that have bends: the lines the router has to look for when the node moves. */
function bentEdgesOf(schema: SchemaFile, id: string) {
  return schema.edges
    .filter(
      (schemaEdge) =>
        (schemaEdge.from.node === id || schemaEdge.to.node === id) &&
        (schema.layout.edges[schemaEdge.id]?.waypoints.length ?? 0) > 0,
    )
    .map((schemaEdge) => schemaEdge.id);
}

/** The line of an edge drawn from nothing over the schema the store has now: what a line that has caught up must be. */
function freshLines(store: EditorStore, ids: string[]): (string | null)[] {
  cleanup();
  mountSheet(createEditorStore(structuredClone(store.getState().schema)));

  return ids.map(lineOf);
}

describe('A bend dragged on a big sheet', () => {
  it('draws the line plain while it moves and looks for it once when the handle is let go', () => {
    const schema = bigBentSchema();
    const store: EditorStore = createEditorStore(schema);

    mountSheet(store);
    // the lines are drawn once each when the sheet opens: the 350 with bends
    expect(calls()).toBe(350);
    const start = { ...schema.layout.edges['e_000']!.waypoints[0]! };

    act(() => store.getState().select({ nodes: [], edges: ['e_000'] }));
    // choosing the edge does not move its line, so it is not looked for again
    expect(calls()).toBe(350);
    const routed = lineOf('e_000');
    const element = handleAt(0);

    fireEvent.pointerDown(element, { pointerId: 1, button: 0, buttons: 1, ...client(start) });
    // a click that does not move is not a drag: the line stays as it is
    expect(calls()).toBe(350);
    expect(lineOf('e_000')).toBe(routed);
    const before = calls();

    for (let step = 1; step <= 8; step++) {
      fireEvent.pointerMove(element, {
        pointerId: 1,
        buttons: 1,
        ...client({ x: start.x + 12 * step, y: start.y - 12 * step }),
      });
      expect(cornersOf(lineOf('e_000'))).toEqual(plainCorners(store.getState().schema, 'e_000'));
    }

    expect(calls() - before).toBe(0);
    expect(store.getState().schema.layout.edges['e_000']?.waypoints[0]).not.toEqual(start);

    fireEvent.pointerUp(element, { pointerId: 1 });
    expect(calls() - before).toBe(1);
    expect(lineOf('e_000')).toBe(freshLines(store, ['e_000'])[0]);
  }, 60_000);

  describe('the plain drawing never outlives the drag', () => {
    function selected() {
      const schema = bigBentSchema();
      const store: EditorStore = createEditorStore(schema);

      mountSheet(store);
      act(() => store.getState().select({ nodes: [], edges: ['e_000'] }));

      return {
        store,
        routed: lineOf('e_000'),
        neighbour: lineOf('e_002'),
        start: { ...schema.layout.edges['e_000']!.waypoints[0]! },
        element: handleAt(0),
      };
    }

    function moveSome(element: SVGGElement, from: Point) {
      for (let step = 1; step <= 3; step++) {
        fireEvent.pointerMove(element, {
          pointerId: 1,
          buttons: 1,
          ...client({ x: from.x + 12 * step, y: from.y - 12 * step }),
        });
      }
    }

    it('a click without a move leaves the line, the number of searches and `d` as they were', () => {
      const { routed, element, start } = selected();
      const before = calls();

      fireEvent.pointerDown(element, { pointerId: 1, button: 0, buttons: 1, ...client(start) });
      expect(lineOf('e_000')).toBe(routed);
      fireEvent.pointerUp(element, { pointerId: 1 });
      expect(lineOf('e_000')).toBe(routed);
      expect(calls() - before).toBe(0);
    }, 60_000);

    it('the pointerup of another pointer does not end it, and a bent neighbour is not drawn plain', () => {
      const { store, neighbour, element, start } = selected();

      fireEvent.pointerDown(element, { pointerId: 1, button: 0, buttons: 1, ...client(start) });
      moveSome(element, start);
      fireEvent.pointerUp(element, { pointerId: 2 });
      expect(cornersOf(lineOf('e_000'))).toEqual(plainCorners(store.getState().schema, 'e_000'));
      expect(lineOf('e_002')).toBe(neighbour);
    }, 60_000);

    for (const end of ['pointerCancel', 'lostPointerCapture', 'buttons0', 'deselect'] as const) {
      it(`ends on ${end}: the line is looked for once and is the one a fresh sheet draws`, () => {
        const { store, element, start } = selected();

        fireEvent.pointerDown(element, { pointerId: 1, button: 0, buttons: 1, ...client(start) });
        moveSome(element, start);
        expect(cornersOf(lineOf('e_000'))).toEqual(plainCorners(store.getState().schema, 'e_000'));
        const before = calls();

        if (end === 'pointerCancel') {
          fireEvent.pointerCancel(element, { pointerId: 1 });
        }

        if (end === 'lostPointerCapture') {
          fireEvent.lostPointerCapture(element, { pointerId: 1 });
        }

        if (end === 'buttons0') {
          fireEvent.pointerMove(element, { pointerId: 1, buttons: 0, ...client(start) });
        }

        if (end === 'deselect') {
          act(() => store.getState().select({ nodes: [], edges: [] }));
        }

        expect(calls() - before).toBe(1);
        const now = lineOf('e_000');

        if (end === 'deselect') {
          // chosen again: still the looked-for line, the flag did not wait for the handles to come back
          act(() => store.getState().select({ nodes: [], edges: ['e_000'] }));
          expect(lineOf('e_000')).toBe(now);
          expect(calls() - before).toBe(1);
        }

        expect(now).toBe(freshLines(store, ['e_000'])[0]);
      }, 60_000);
    }
  });

  it('the oracle of the plain line agrees with a line worked out by hand', () => {
    // e_000: n_000 at (72, 96) to n_001 at (288, 96), handles of 12 px, two bends
    const source: PathAnchor = { x: 262, y: 128, side: 'right' };
    const target: PathAnchor = { x: 282, y: 128, side: 'left' };

    expect(
      oldRoute(source, target, [
        { x: 267, y: 104 },
        { x: 277, y: 152 },
      ]),
    ).toEqual([
      { x: 262, y: 128 },
      { x: 267, y: 128 },
      { x: 267, y: 104 },
      { x: 277, y: 104 },
      { x: 277, y: 152 },
      { x: 277, y: 128 },
      { x: 282, y: 128 },
    ]);
    const schema = bigBentSchema();

    expect(plainCorners(schema, 'e_000')).toEqual(
      oldRoute(source, target, schema.layout.edges['e_000']!.waypoints),
    );
  });
});

describe('An edit that leaves a line where it is, on a big sheet', () => {
  for (const id of ['n_000', 'n_001']) {
    it(`renaming ${id} letter by letter looks for no line again and draws the same one`, () => {
      const store: EditorStore = createEditorStore(bigBentSchema());

      mountSheet(store);
      const bent = bentEdgesOf(store.getState().schema, id);

      expect(bent).toContain('e_000');
      const lines = bent.map(lineOf);
      const before = calls();

      for (const name of ['R', 'Re', 'Ren', 'Rena']) {
        act(() => {
          store.getState().dispatch({ type: 'updateNode', id, patch: { name } });
        });
      }

      expect(calls() - before).toBe(0);
      expect(bent.map(lineOf)).toEqual(lines);
    }, 60_000);
  }

  it('choosing the edge and letting it go looks for no line again and draws the same one', () => {
    const store: EditorStore = createEditorStore(bigBentSchema());

    mountSheet(store);
    const line = lineOf('e_000');
    const before = calls();

    act(() => store.getState().select({ nodes: [], edges: ['e_000'] }));
    expect(screen.getAllByTestId('canvas-waypoint')).toHaveLength(2);
    expect(lineOf('e_000')).toBe(line);
    act(() => store.getState().select({ nodes: [], edges: ['e_002'] }));
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(lineOf('e_000')).toBe(line);
    expect(calls() - before).toBe(0);
  }, 60_000);

  // the control: the same sheet, an edit that does change the line
  it('a changed bend still looks for the line once and draws a new one', () => {
    const store: EditorStore = createEditorStore(bigBentSchema());

    mountSheet(store);
    const line = lineOf('e_000');
    const before = calls();
    const [first, second] = store.getState().schema.layout.edges['e_000']!.waypoints;

    act(() => {
      store.getState().dispatch({
        type: 'setEdgeWaypoints',
        id: 'e_000',
        waypoints: [{ x: first!.x + 12, y: first!.y }, second!],
      });
    });
    expect(calls() - before).toBe(1);
    expect(lineOf('e_000')).not.toBe(line);
    expect(lineOf('e_000')).toBe(freshLines(store, ['e_000'])[0]);
  }, 60_000);

  it('a moved end still looks for each bent line of the node once and draws new ones', () => {
    const store: EditorStore = createEditorStore(bigBentSchema());

    mountSheet(store);
    const bent = bentEdgesOf(store.getState().schema, 'n_000');

    expect(bent).toEqual(['e_000', 'e_480']);
    const lines = bent.map(lineOf);
    const before = calls();
    const at = layoutPosition(store.getState().schema, 'n_000');

    act(() => {
      store.getState().dispatch({
        type: 'moveNodes',
        moves: [{ id: 'n_000', x: at.x + 36, y: at.y + 36 }],
      });
    });
    expect(calls() - before).toBe(bent.length);
    expect(bent.map(lineOf)).not.toEqual(lines);
    expect(bent.map(lineOf)).toEqual(freshLines(store, bent));
  }, 60_000);
});

describe('A node dragged on a big sheet', () => {
  // d3-drag reads event.view and listens on it for the rest of the gesture (see canvas.test.tsx)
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

  const cornerOf = (wrapper: Element): Point => {
    const [x = 0, y = 0] = ((wrapper as HTMLElement).style.transform.match(/-?[\d.]+/g) ?? []).map(
      Number,
    );

    return { x, y };
  };

  async function mountDragging(id: string) {
    const schema = bigBentSchema();
    const store: EditorStore = createEditorStore(schema);

    mountSheet(store);
    // the view is fitted on the first update after the nodes are known; a drag before it would jump
    act(() => store.getState().select({ nodes: [id], edges: [] }));
    await waitFor(() => {
      const viewport = document.querySelector('.react-flow__viewport') as HTMLElement;

      expect(viewport.style.transform).not.toBe('translate(0px) scale(1)');
    });
    const wrapper = document.querySelector(`.react-flow__node[data-id="${id}"]`) as HTMLElement;

    return { store, schema, wrapper };
  }

  // the end that is dragged is the target of e_000 (n_001) or the source of e_000 and e_480 (n_000)
  for (const id of ['n_001', 'n_000']) {
    it(`draws the bent lines of ${id} plain while it moves and looks for each once when it is let go`, async () => {
      const { store, schema, wrapper } = await mountDragging(id);
      const bentEdges = bentEdgesOf(schema, id);

      expect(bentEdges.length).toBe(id === 'n_001' ? 1 : 2);
      const before = calls();
      let followed = 0;

      mouse(wrapper, 'mouseDown', 400, 300);

      for (const [x, y] of [
        [430, 320],
        [470, 360],
        [500, 400],
      ] as const) {
        mouse(wrapper, 'mouseMove', x, y);

        // the first move only starts the drag; the node has not left its place yet
        if (cornerOf(wrapper).x === layoutPosition(schema, id).x) {
          continue;
        }

        followed++;
        const corners = new Map([[id, cornerOf(wrapper)]]);

        for (const edge of bentEdges) {
          expect(cornersOf(lineOf(edge))).toEqual(plainCorners(schema, edge, corners));
        }
      }

      expect(followed).toBeGreaterThanOrEqual(2);
      expect(calls() - before).toBe(0);

      mouse(wrapper, 'mouseUp', 500, 400);
      expect(store.getState().schema.layout.nodes[id]).not.toEqual(layoutPosition(schema, id));
      expect(calls() - before).toBe(bentEdges.length);
      expect(bentEdges.map(lineOf)).toEqual(freshLines(store, bentEdges));
    }, 60_000);
  }

  it('has a line without bends follow its node in the render that moves the node', async () => {
    const { wrapper } = await mountDragging('n_001');
    // the lines of n_001 without bends are e_001 and e_481
    const seen: { node: string; was: string }[] = [];

    mouse(wrapper, 'mouseDown', 400, 300);
    let was = wrapper.style.transform;

    probe.onSmooth = () => seen.push({ node: wrapper.style.transform, was });

    for (const [x, y] of [
      [430, 320],
      [470, 360],
    ] as const) {
      mouse(wrapper, 'mouseMove', x, y);
      was = wrapper.style.transform;
    }

    probe.onSmooth = null;
    mouse(wrapper, 'mouseUp', 470, 360);
    // each line is drawn before the commit that moves the node, not in a render after it
    expect(seen.length).toBeGreaterThanOrEqual(2);

    for (const { node, was } of seen) {
      expect(node).toBe(was);
    }
  }, 60_000);
});
