import type { Position } from '@xyflow/react';
import { HANDLE_SIZE, NODE_HEIGHT, NODE_WIDTH, SNAP_STEP } from './metrics';
import type { Point } from './point';

/** Kept for `waypoint-handles.tsx`, which RF-13 owns; the one point type is `Point`. */
export type PathPoint = Point;

/** A handle of a node: where the line starts or ends, and the side of the node it sits on. */
export interface PathAnchor extends Point {
  /** The values of React Flow's `Position`, as strings, so that `Position.Left` and `'left'` both fit. */
  side: `${Position}`;
}

export interface OrthogonalPath {
  /** The SVG path: `M x y L x y ...`, with a `Q` curve at each right-angled corner when a radius is given. */
  path: string;
  /** The corner points of the polyline, the two ends included, without repeated or collinear points. */
  points: Point[];
  /** The middle of the polyline by length: where the name goes. */
  labelX: number;
  labelY: number;
}

const isHorizontalSide = (side: PathAnchor['side']) => side === 'left' || side === 'right';

/**
 * The line of an edge with manual bends: from the handle `source` through every point of `waypoints`
 * (absolute coordinates of the sheet, left where they are when a node moves) to the handle `target`,
 * in the order of the list, all of its segments horizontal or vertical. The line has to
 * - leave the source handle straight out of its side and enter the target handle straight into its
 *   side, from outside, so the arrow always points into the node;
 * - keep out of the body of either node (the node behind a handle is known from the handle: nodes have
 *   one size, `NODE_HANDLES`);
 * - never turn back on itself: no two legs run along one line in opposite directions, no stretch is
 *   drawn twice, so a bend beside the straight way between the nodes is a detour, not a dead-end branch.
 *
 * It is first drawn the plain way (`directRoute`), and that line stays whenever it keeps the rules, so a
 * line that has always been right is drawn as it always was. Only a line that breaks them is looked for
 * again (`routed`): the shortest that keeps them, then the one with fewest corners, along the lines
 * through the bends and the handles, `STANDOFF` beside the bends and outside the nodes and halfway
 * between the nodes; a bend may then lie on a straight run. When the searches run out of their steps
 * before they have a line that does not run over itself, the first way they found is drawn (it keeps
 * out of the nodes, but a stretch of it may be drawn twice): never a line through a node. A line with
 * no such way, because a handle ring is in the way (nodes closer than a ring, a bend inside a ring), is
 * looked for with only the bodies of the nodes in the way: it goes round both of them, with as many
 * corners as it takes, and keeps out of the bodies. Only a line with no way even then (a bend inside a
 * node, nodes on top of each other, a handle that faces into the other node) is drawn through the
 * node: first looked for with nothing in the way, and when there is still none, the plain line.
 *
 * With a `cornerRadius` above 0 every right-angled corner is rounded the way React Flow's smoothstep
 * rounds it: the leg before the corner stops `r` short of it, a quadratic curve runs through the corner
 * point, and the next leg starts `r` past it, where `r` is at most half of each of the two legs. A
 * point where the line turns back on itself stays a sharp corner. The label stays on the straight
 * polyline's middle (`points`), not on the rounded path.
 */
export function orthogonalPath(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  cornerRadius = 0,
): OrthogonalPath {
  const direct = directRoute(source, target, waypoints);
  const spent: Spent = { exhausted: false, plain: null, total: 0 };
  const points = keepsRules(direct, source, target)
    ? direct
    : (routed(source, target, waypoints, true, false, spent, MOST_STEPS) ??
      routed(source, target, waypoints, true, true, spent, MORE_STEPS) ??
      (spent.exhausted ? spent.plain : null) ??
      withoutRings(direct, source, target, waypoints, spent));

  return { path: toPath(points, cornerRadius), points, ...middle(points) };
}

/**
 * The line for one that has no way round the nodes with their handle rings in the way: looked for with
 * nothing in the way. When that goes through the body of a node, it is looked for again with just the
 * bodies in the way, with the steps one line has left; the first way found stays when it runs over
 * itself, as a line through a node is worse. Where there is no way at all, the line through the node
 * stays.
 */
function withoutRings(
  direct: Point[],
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  spent: Spent,
): Point[] {
  const open = routed(source, target, waypoints, false, true, spent, MOST_STEPS) ?? direct;

  if (!goesThroughNode(open, source, target)) {
    return open;
  }

  // the steps this line has left of what one line may take; the way found stays out of `spent`
  const left = MOST_LINE_STEPS - spent.total;

  if (left <= 0) {
    return open;
  }

  const round: Spent = { exhausted: false, plain: null, total: 0 };
  const plain = routed(source, target, waypoints, true, false, round, left, true);

  if (plain !== null) {
    return plain;
  }

  const lanes =
    left > round.total
      ? routed(source, target, waypoints, true, true, round, left - round.total, true)
      : null;

  return lanes ?? round.plain ?? open;
}

/**
 * The line `orthogonalPath` starts from, with no search round the nodes and no check of the rules: what
 * the sheet drew through bends before there was a search. For a line whose ends or bends are moving
 * right now; it costs nothing, and it is not always the line `orthogonalPath` gives once they stop.
 */
export function plainPath(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  cornerRadius = 0,
): OrthogonalPath {
  const points = directRoute(source, target, waypoints);

  return { path: toPath(points, cornerRadius), points, ...middle(points) };
}

/**
 * The line `shifted`, a parallel of the line `base` an automatic edge has alone (edge-lanes.ts), drawn the
 * way `orthogonalPath` draws its lines. It is drawn only when it breaks no rule `base` kept: it leaves and
 * enters straight, keeps out of the bodies of the nodes, does not run over itself and has no hairpin
 * (SSD-380) where `base` had none; otherwise `null`, and the edge keeps `base`.
 */
export function parallelPath(
  source: PathAnchor,
  target: PathAnchor,
  base: readonly Point[],
  shifted: readonly Point[],
  cornerRadius = 0,
): OrthogonalPath | null {
  const points = simplify(shifted);
  const was = ruleBreaks(base, source, target);

  if (points.length < 2 || ruleBreaks(points, source, target).some((n, i) => n > was[i]!)) {
    return null;
  }

  return { path: toPath(points, cornerRadius), points, ...middle(points) };
}

/** How many times the line breaks each rule of `orthogonalPath`: leaving, entering, going through a node, running over itself, hairpins. */
function ruleBreaks(points: readonly Point[], source: PathAnchor, target: PathAnchor): number[] {
  const n = points.length;

  if (n < 2) {
    return [1, 1, 0, 0, 0];
  }

  return [
    heads(points[0]!, points[1]!, OUT[source.side]) ? 0 : 1,
    heads(points[n - 2]!, points[n - 1]!, (OUT[target.side] + 2) % 4) ? 0 : 1,
    goesThroughNode(points, source, target) ? 1 : 0,
    runsOverItself(points) ? 1 : 0,
    hairpins(points).length,
  ];
}

/**
 * The plain line: two neighbouring points that share neither x nor y get a right angle between them,
 * and which way it turns is the rule:
 * - the first stretch (handle -> first bend) leaves the handle along its side: horizontal from a left
 *   or right handle, vertical from a top or bottom one;
 * - the last stretch (last bend -> handle) arrives along the side of the target handle: its last leg is
 *   horizontal into a left or right handle, vertical into a top or bottom one;
 * - a stretch between two bends turns first: its first leg is perpendicular to the leg before it;
 * - a stretch whose points already share an axis is a single straight leg.
 * Points that repeat, and points on a straight run between their neighbours, are dropped; a point where
 * the line turns back on itself stays. Without waypoints it is the two-leg or one-leg connection.
 */
function directRoute(source: PathAnchor, target: PathAnchor, waypoints: readonly Point[]): Point[] {
  const stops: Point[] = [source, ...waypoints, target];
  const raw: Point[] = [{ x: source.x, y: source.y }];
  // whether the leg that has just been drawn was horizontal; the source side stands in for the first
  let horizontal = isHorizontalSide(source.side);
  let first = true;

  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];

    if (a === undefined || b === undefined) {
      continue;
    }

    const last = i === stops.length - 1;

    if (a.x !== b.x && a.y !== b.y) {
      // true: the first leg is horizontal, to (b.x, a.y)
      let horizontalFirst: boolean;

      if (last) {
        horizontalFirst = !isHorizontalSide(target.side);
      } else if (first) {
        horizontalFirst = isHorizontalSide(source.side);
      } else {
        horizontalFirst = !horizontal;
      }

      raw.push(horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y });
      horizontal = !horizontalFirst;
    } else if (a.y === b.y && a.x !== b.x) {
      horizontal = true;
    } else if (a.x === b.x && a.y !== b.y) {
      horizontal = false;
    }

    raw.push({ x: b.x, y: b.y });
    first = false;
  }

  return simplify(raw);
}

/**
 * How far outside a node and beside a bend the line may run on its way round them: 2 grid steps. It is
 * a line the route may turn on, not a leg the route must make.
 */
const STANDOFF = 2 * SNAP_STEP;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** East, south, west, north: the number of a direction is the index into `DX` and `DY`; +2 is the opposite. */
const DX = [1, 0, -1, 0] as const;
const DY = [0, 1, 0, -1] as const;
/** The quarter turns of the next step, from the direction it comes in: straight on, one side, the other. */
const TURNS = [0, 1, 3] as const;
const OUT: Record<PathAnchor['side'], number> = { right: 0, bottom: 1, left: 2, top: 3 };

/**
 * The node behind a handle, with the handle itself (React Flow puts the end of the line on the outer
 * edge of the handle, `NODE_HANDLES`): the border of this box passes through the handle, so the line
 * may start on it, but never goes inside.
 */
function boxBehind(a: PathAnchor): Box {
  const w = NODE_WIDTH + HANDLE_SIZE;
  const h = NODE_HEIGHT + HANDLE_SIZE;

  switch (a.side) {
    case 'right':
      return { left: a.x - w, right: a.x, top: a.y - h / 2, bottom: a.y + h / 2 };
    case 'left':
      return { left: a.x, right: a.x + w, top: a.y - h / 2, bottom: a.y + h / 2 };
    case 'top':
      return { left: a.x - w / 2, right: a.x + w / 2, top: a.y, bottom: a.y + h };
    case 'bottom':
      return { left: a.x - w / 2, right: a.x + w / 2, top: a.y - h, bottom: a.y };
  }
}

/** Whether the straight piece from `a` to `b` (on one horizontal or vertical line) goes through the inside of `box`. */
function crosses(box: Box, a: Point, b: Point): boolean {
  if (a.y === b.y) {
    return (
      box.top < a.y &&
      a.y < box.bottom &&
      Math.max(a.x, b.x) > box.left &&
      Math.min(a.x, b.x) < box.right
    );
  }

  return (
    box.left < a.x &&
    a.x < box.right &&
    Math.max(a.y, b.y) > box.top &&
    Math.min(a.y, b.y) < box.bottom
  );
}

/** Whether `p` is inside `box`, not on its border. */
const inside = (box: Box, p: Point) =>
  box.left < p.x && p.x < box.right && box.top < p.y && p.y < box.bottom;

/** Whether the leg from `a` to `b` heads in direction `d`. */
const heads = (a: Point, b: Point, d: number) =>
  Math.sign(b.x - a.x) === DX[d] && Math.sign(b.y - a.y) === DY[d];

/** Whether the line leaves the source and enters the target straight and from outside, keeps out of the bodies of both nodes and never runs over itself. */
function keepsRules(points: readonly Point[], source: PathAnchor, target: PathAnchor): boolean {
  const n = points.length;

  if (n < 2) {
    return false;
  }

  if (!heads(points[0]!, points[1]!, OUT[source.side])) {
    return false;
  }

  if (!heads(points[n - 2]!, points[n - 1]!, (OUT[target.side] + 2) % 4)) {
    return false;
  }

  return !goesThroughNode(points, source, target) && !runsOverItself(points);
}

/** The bodies of the two nodes, without the rings of the handles: the plain line may run along a node. */
function bodiesOf(source: PathAnchor, target: PathAnchor): [Box, Box] {
  const half = HANDLE_SIZE / 2;
  const body = (a: PathAnchor): Box => {
    const b = boxBehind(a);

    return {
      left: b.left + half,
      top: b.top + half,
      right: b.right - half,
      bottom: b.bottom - half,
    };
  };

  return [body(source), body(target)];
}

/** Whether a leg of the line goes through the body of either node. */
function goesThroughNode(
  points: readonly Point[],
  source: PathAnchor,
  target: PathAnchor,
): boolean {
  const boxes = bodiesOf(source, target);

  return points.some((b, i) => i > 0 && boxes.some((box) => crosses(box, points[i - 1]!, b)));
}

/** The middle line of the gap between two boxes on one axis, when they do not overlap on it (it may be the border they share). */
const between = (a: Box, b: Box, low: 'left' | 'top', high: 'right' | 'bottom'): number[] => {
  if (b[low] >= a[high]) {
    return [(a[high] + b[low]) / 2];
  }

  if (a[low] >= b[high]) {
    return [(b[high] + a[low]) / 2];
  }

  return [];
};

const sortedUnique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

const EPSILON = 1e-6;

/**
 * The ways the search has reached and not yet followed, the cheapest first. What a way costs: `ahead`
 * (its length and the least it still has to go: the A* estimate), then corners, then `off` (how far the
 * turns are from the lines the route would take on its own, `offX` and `offY`), then `late` (smaller the
 * farther along its heading each turn is made: of equal lines the one that goes on straight longer
 * wins; each turn adds a positive amount, so that the search stays exact). Kept in typed arrays: the
 * search pushes thousands of them.
 */
class Frontier {
  private size = 0;
  private count = 0;
  private heap = new Int32Array(256);
  ahead = new Float64Array(256);
  length = new Float64Array(256);
  corners = new Float64Array(256);
  off = new Float64Array(256);
  late = new Float64Array(256);
  state = new Int32Array(256);
  /** The state the way came from, -1 at the start. */
  from = new Int32Array(256);

  get empty(): boolean {
    return this.size === 0;
  }

  private cheaper(a: number, b: number): boolean {
    const { ahead, corners, off, late } = this;

    if (Math.abs(ahead[a]! - ahead[b]!) > EPSILON) {
      return ahead[a]! < ahead[b]!;
    }

    if (corners[a] !== corners[b]) {
      return corners[a]! < corners[b]!;
    }

    if (Math.abs(off[a]! - off[b]!) > EPSILON) {
      return off[a]! < off[b]!;
    }

    return late[a]! < late[b]! - EPSILON;
  }

  private grow(): void {
    const more = <T extends Float64Array | Int32Array>(a: T): T => {
      const b = new (a.constructor as new (n: number) => T)(a.length * 2);

      b.set(a);

      return b;
    };

    this.ahead = more(this.ahead);
    this.length = more(this.length);
    this.corners = more(this.corners);
    this.off = more(this.off);
    this.late = more(this.late);
    this.state = more(this.state);
    this.from = more(this.from);
  }

  push(
    ahead: number,
    length: number,
    corners: number,
    off: number,
    late: number,
    state: number,
    from: number,
  ): void {
    if (this.count === this.ahead.length) {
      this.grow();
    }

    if (this.size === this.heap.length) {
      const heap = new Int32Array(this.heap.length * 2);

      heap.set(this.heap);
      this.heap = heap;
    }

    const id = this.count++;

    this.ahead[id] = ahead;
    this.length[id] = length;
    this.corners[id] = corners;
    this.off[id] = off;
    this.late[id] = late;
    this.state[id] = state;
    this.from[id] = from;
    const heap = this.heap;
    let i = this.size++;

    while (i > 0) {
      const parent = (i - 1) >> 1;

      if (!this.cheaper(id, heap[parent]!)) {
        break;
      }

      heap[i] = heap[parent]!;
      i = parent;
    }

    heap[i] = id;
  }

  /** The cheapest entry, taken out of the queue. */
  pop(): number {
    const heap = this.heap;
    const top = heap[0]!;
    const last = heap[--this.size]!;
    let i = 0;

    for (;;) {
      const l = 2 * i + 1;

      if (l >= this.size) {
        break;
      }

      const r = l + 1;
      const least = r < this.size && this.cheaper(heap[r]!, heap[l]!) ? r : l;

      if (!this.cheaper(heap[least]!, last)) {
        break;
      }

      heap[i] = heap[least]!;
      i = least;
    }

    heap[i] = last;

    return top;
  }
}

/**
 * How many searches the way that does not run over itself may take, the first one and the ones after
 * it: on the small grid, where a way that is not found soon is mostly not there, and with the lanes.
 */
const FIRST_SEARCHES = 2;
const MOST_SEARCHES = 16;

/**
 * The states all the searches on one grid may take out of the queue together (a few ms). The grid with
 * lanes may take `MORE_STEPS`: a line that needs more than `MOST_STEPS` there (about 1 in 1000 with
 * three bends put anywhere) is found with the steps the grid without the nodes would have had; when it
 * is still not found, the way found first is drawn (`Spent`), and that grid is not looked at. So the
 * steps for one line never come to more than three times `MOST_STEPS`.
 */
const MOST_STEPS = 20000;
const MORE_STEPS = 2 * MOST_STEPS;
const MOST_LINE_STEPS = 3 * MOST_STEPS;

/**
 * What the searches that keep the nodes in the way leave for `orthogonalPath`: whether one of them
 * stopped at its limit and so did not show that there is no such line (`exhausted`; on the grid with
 * lanes also at `MOST_SEARCHES`), and `plain`, the first way the last of them found, before the
 * stretches that run over themselves were looked at again.
 */
interface Spent {
  exhausted: boolean;
  plain: Point[] | null;
  /** The states taken out of the queue by all the searches so far. */
  total: number;
}

/**
 * The cheapest line that keeps the rules of `orthogonalPath`, on the grid of the lines through the
 * handles and the bends, `STANDOFF` outside the nodes and halfway between the nodes; with `lanes`, also
 * `STANDOFF` beside the handles and the bends and twice `STANDOFF` outside the nodes, for a stretch
 * that has to come back past the way of another (the grid is about six times larger, so it is the
 * second try). A search over (point, heading, bends passed) that goes straight on or turns a right
 * angle, never back. It does not remember its own way, so a line that runs over a piece of the grid
 * twice is looked for again with that piece closed to one of the two stretches (`untangled`).
 * `null` when there is no such line. `solid`: the bodies of the two nodes are in the way.
 */
function routed(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  solid: boolean,
  lanes: boolean,
  spent: Spent,
  most: number,
  bodiesOnly = false,
): Point[] | null {
  const bends: Point[] = [];

  for (const p of waypoints) {
    const prev = bends[bends.length - 1] ?? source;
    const same = (q: Point) => q.x === p.x && q.y === p.y;

    if (!same(prev) && !same(target) && !same(source)) {
      bends.push(p);
    }
  }

  const boxes = bodiesOnly
    ? bodiesOf(source, target)
    : ([boxBehind(source), boxBehind(target)] as const);

  // a bend inside a node cannot be reached from outside it
  if (solid && bends.some((p) => boxes.some((b) => inside(b, p)))) {
    return null;
  }

  // with only the bodies in the way, the line may also run in the gap of less than a ring between a
  // handle and the body of the other node, so there is a line halfway across it
  const narrow = (values: number[]) =>
    bodiesOnly
      ? values.flatMap((v, i) =>
          values
            .slice(i + 1)
            .filter((w) => v !== w && Math.abs(v - w) < HANDLE_SIZE)
            .map((w) => (v + w) / 2),
        )
      : [];
  const ownX = [
    source.x,
    target.x,
    ...boxes.flatMap((b) => [b.left - STANDOFF, b.right + STANDOFF]),
    ...between(boxes[0], boxes[1], 'left', 'right'),
    ...narrow([source.x, target.x, ...boxes.flatMap((b) => [b.left, b.right])]),
  ];
  const laneX = [source.x, target.x, ...bends.map((p) => p.x)]
    .flatMap((x) => [x - STANDOFF, x + STANDOFF])
    .concat(boxes.flatMap((b) => [b.left - 2 * STANDOFF, b.right + 2 * STANDOFF]));
  const ownY = [
    source.y,
    target.y,
    ...boxes.flatMap((b) => [b.top - STANDOFF, b.bottom + STANDOFF]),
    ...between(boxes[0], boxes[1], 'top', 'bottom'),
    ...narrow([source.y, target.y, ...boxes.flatMap((b) => [b.top, b.bottom])]),
  ];
  const laneY = [source.y, target.y, ...bends.map((p) => p.y)]
    .flatMap((y) => [y - STANDOFF, y + STANDOFF])
    .concat(boxes.flatMap((b) => [b.top - 2 * STANDOFF, b.bottom + 2 * STANDOFF]));
  const xs = sortedUnique([...ownX, ...(lanes ? laneX : []), ...bends.map((p) => p.x)]);
  const ys = sortedUnique([...ownY, ...(lanes ? laneY : []), ...bends.map((p) => p.y)]);
  // the lines the route takes when nothing but the nodes asks for another: a turn off them is worse than
  // one on them, so that a bend put on a straight run does not move the corners of the line
  const own = (values: number[], lines: number[]) =>
    values.map((v) => Math.min(...lines.map((l) => Math.abs(l - v))));
  const offX = own(xs, ownX);
  const offY = own(ys, ownY);
  const nx = xs.length;
  const ny = ys.length;
  const total = nx * ny;
  const xIndex = new Map(xs.map((x, i) => [x, i]));
  const yIndex = new Map(ys.map((y, i) => [y, i]));
  const vertex = (p: Point) => xIndex.get(p.x)! * ny + yIndex.get(p.y)!;
  const at = (v: number): Point => ({ x: xs[Math.floor(v / ny)]!, y: ys[v % ny]! });
  const start = vertex(source);
  const goal = vertex(target);

  if (start === goal) {
    return null;
  }

  const stops = bends.map(vertex);
  const last = bends.length;
  const arrival = (OUT[target.side] + 2) % 4;
  const step = [ny, 1, -ny, -1] as const;
  // open[v * 4 + d]: the move from v in direction d stays on the grid and, when solid, out of the nodes
  const open = new Uint8Array(total * 4);

  for (let v = 0; v < total; v++) {
    const ix = Math.floor(v / ny);
    const iy = v % ny;

    for (let d = 0; d < 4; d++) {
      const jx = ix + DX[d]!;
      const jy = iy + DY[d]!;

      if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) {
        continue;
      }

      if (solid && boxes.some((b) => crosses(b, at(v), at(v + step[d]!)))) {
        continue;
      }

      open[v * 4 + d] = 1;
    }
  }

  const states = (last + 1) * total * 4;

  // the least length left from a vertex, `passed` bends passed: to the next bend, then from bend to bend
  // and on to the target (A*: never more than the way really has to go)
  const aims = [...stops, goal];
  const rest = aims.map(() => 0);

  for (let k = aims.length - 2; k >= 0; k--) {
    rest[k] = rest[k + 1]! + apart(aims[k]!, aims[k + 1]!);
  }

  function apart(v: number, w: number): number {
    return (
      Math.abs(xs[Math.floor(v / ny)]! - xs[Math.floor(w / ny)]!) +
      Math.abs(ys[v % ny]! - ys[w % ny]!)
    );
  }

  const beyond = Math.max(...xs.map(Math.abs), ...ys.map(Math.abs));

  let steps = 0;

  /** The states of the cheapest way to the target, without the moves in `closed` ((passed * total + v) * 4 + d). */
  function search(closed: ReadonlySet<number>): number[] | null {
    const done = new Uint8Array(states);
    const from = new Int32Array(states);
    const queue = new Frontier();
    const startState = start * 4 + OUT[source.side];

    queue.push(apart(start, aims[0]!) + rest[0]!, 0, 0, 0, 0, startState, -1);

    while (!queue.empty) {
      const item = queue.pop();
      const state = queue.state[item]!;

      if (done[state] === 1) {
        continue;
      }

      if (++steps > most) {
        return null;
      }

      spent.total++;
      done[state] = 1;
      from[state] = queue.from[item]!;
      const d = state % 4;
      const v = Math.floor(state / 4) % total;
      const passed = Math.floor(state / 4 / total);

      if (v === goal && d === arrival && passed === last) {
        const way: number[] = [];

        for (let s = state; s !== -1; s = from[s]!) {
          way.push(s);
        }

        return way.reverse();
      }

      const hx = xs[Math.floor(v / ny)]!;
      const hy = ys[v % ny]!;
      const length = queue.length[item]!;
      const corners = queue.corners[item]!;
      const off = queue.off[item]!;
      const late = queue.late[item]!;

      // straight on; a turn is made at once together with the first step after it, so it can never be a U-turn
      for (let turn = 0; turn < (v === start ? 1 : 3); turn++) {
        const nd = (d + TURNS[turn]!) % 4;

        if (open[v * 4 + nd] !== 1 || closed.has((passed * total + v) * 4 + nd)) {
          continue;
        }

        const next = v + step[nd]!;

        if (next === start) {
          continue;
        }

        // the target is entered once, from outside, when every bend has been passed
        if (next === goal && (nd !== arrival || passed !== last)) {
          continue;
        }

        const reached = passed < last && next === stops[passed] ? passed + 1 : passed;
        const nextState = (reached * total + next) * 4 + nd;

        if (done[nextState] === 1) {
          continue;
        }

        const further =
          length + Math.abs(xs[Math.floor(next / ny)]! - hx) + Math.abs(ys[next % ny]! - hy);
        const turned = turn !== 0;
        let turnOff = 0;

        if (turned) {
          turnOff = d % 2 === 0 ? offX[Math.floor(v / ny)]! : offY[v % ny]!;
        }

        queue.push(
          further + apart(next, aims[reached]!) + rest[reached]!,
          further,
          corners + (turned ? 1 : 0),
          off + turnOff,
          late + (turned ? beyond - DX[d]! * hx - DY[d]! * hy : 0),
          nextState,
          state,
        );
      }
    }

    return null;
  }

  let searches = 0;

  /**
   * The cheapest way without the moves in `closed`. When it runs over a piece of the grid twice, the
   * pieces the first two stretches that share one run over again are closed to one of them, the later
   * first, then the earlier, and the way is looked for again; at most `FIRST_SEARCHES` or `MOST_SEARCHES` searches.
   */
  function untangled(closed: ReadonlySet<number>): number[] | null {
    if (++searches > (lanes ? MOST_SEARCHES : FIRST_SEARCHES)) {
      if (solid && lanes) {
        spent.exhausted = true;
      }

      return null;
    }

    const way = search(closed);

    if (way === null) {
      return null;
    }

    if (solid && closed.size === 0) {
      spent.plain = simplify(way.map((s) => at(Math.floor(s / 4) % total)));
    }

    // the stretch that went along each piece of the grid first, and the moves of the first two
    // stretches found to share pieces
    const first = new Map<number, number>();
    let shared: { earlier: number; later: number; moves: [number, number, number][] } | null = null;

    for (let i = 1; i < way.length; i++) {
      const s = way[i - 1]!;
      const v = Math.floor(s / 4) % total;
      const passed = Math.floor(s / 4 / total);
      const d = way[i]! % 4;
      const w = v + step[d]!;
      const piece = Math.min(v, w) * total + Math.max(v, w);
      const before = first.get(piece);

      if (before === undefined) {
        first.set(piece, passed);
        continue;
      }

      shared ??= { earlier: before, later: passed, moves: [] };

      if (shared.earlier === before && shared.later === passed) {
        shared.moves.push([v, w, d]);
      }
    }

    if (shared === null) {
      return way;
    }

    const { earlier, later, moves } = shared;

    for (const stretch of earlier === later ? [later] : [later, earlier]) {
      const more = new Set(closed);

      for (const [v, w, d] of moves) {
        more.add((stretch * total + v) * 4 + d);
        more.add((stretch * total + w) * 4 + ((d + 2) % 4));
      }

      const found = untangled(more);

      if (found !== null) {
        return found;
      }
    }

    return null;
  }

  const way = untangled(new Set());

  if (way === null) {
    // after more than `MOST_STEPS` (a search that stopped at its limit, here or on the grid without
    // lanes) it is not shown that there is no line: the other grids have no more steps to give
    if (solid && steps > MOST_STEPS) {
      spent.exhausted = true;
    }

    return null;
  }

  return separated(
    simplify(way.map((s) => at(Math.floor(s / 4) % total))),
    bends,
    // on the grid without the nodes the search ignores them, but a leg that `separated` moves must not
    // be moved into one: the line would then be thrown away for another, with crossings
    solid ? boxes : bodiesOf(source, target),
  );
}

/** The axis across the legs `a`-`b` and `c`-`d` when both run level or both run upright; else `null`. */
function acrossAxis(a: Point, b: Point, c: Point, d: Point): 'x' | 'y' | null {
  if (a.y === b.y && c.y === d.y) {
    return 'y';
  }

  if (a.x === b.x && c.x === d.x) {
    return 'x';
  }

  return null;
}

/**
 * The pairs of legs (by the index of their first point) that run side by side in opposite directions,
 * closer than a grid step, with a stretch of the way in common: the line goes out along one and comes
 * back along the other, a few px away. The search cannot see them: it draws its lines on grid lines that
 * lie 2 px apart where a bend, a node's frame and the middle of a gap are close together. Legs on one
 * line (no gap) are not these: `runsOverItself` has them.
 */
function hairpins(points: readonly Point[]): [number, number][] {
  const found: [number, number][] = [];

  for (let i = 0; i + 1 < points.length; i++) {
    for (let j = i + 1; j + 1 < points.length; j++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const c = points[j]!;
      const d = points[j + 1]!;
      const across = acrossAxis(a, b, c, d);

      if (across === null) {
        continue;
      }

      const along = across === 'y' ? 'x' : 'y';
      const gap = Math.abs(a[across] - c[across]);

      if (gap === 0 || gap >= SNAP_STEP) {
        continue;
      }

      const shared =
        Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) -
        Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along]));

      if (shared > 0 && Math.sign(b[along] - a[along]) === -Math.sign(d[along] - c[along])) {
        found.push([i, j]);
      }
    }
  }

  return found;
}

/** The line with leg `k` (the one from point `k` to point `k + 1`) moved sideways onto `to`; `null` when that cannot be done. */
function shifted(points: readonly Point[], k: number, to: number): Point[] | null {
  // the first and the last leg start and end on a handle, and the legs next to the moved one are
  // stretched or shortened: they stay, with their direction
  if (k < 1 || k + 3 > points.length) {
    return null;
  }

  const a = points[k]!;
  const b = points[k + 1]!;
  const vertical = a.x === b.x;
  const across = vertical ? 'x' : 'y';
  const out = points.slice();

  out[k] = { ...a, [across]: to };
  out[k + 1] = { ...b, [across]: to };
  const before = points[k - 1]![across];
  const after = points[k + 2]![across];

  if ((a[across] - before) * (to - before) <= 0 || (after - b[across]) * (after - to) <= 0) {
    return null;
  }

  return out;
}

/** Whether `p` lies on the line, at a corner or along a leg. */
const lies = (points: readonly Point[], p: Point) =>
  points.some(
    (b, i) =>
      i > 0 &&
      p.x >= Math.min(points[i - 1]!.x, b.x) &&
      p.x <= Math.max(points[i - 1]!.x, b.x) &&
      p.y >= Math.min(points[i - 1]!.y, b.y) &&
      p.y <= Math.max(points[i - 1]!.y, b.y),
  );

/** How many corners of the line lie on a leg that does not end in them: the line touches itself there. */
function touches(points: readonly Point[]): number {
  let count = 0;

  points.forEach((p, v) => {
    for (let l = 1; l < points.length; l++) {
      if (l === v || l - 1 === v) {
        continue;
      }

      const a = points[l - 1]!;
      const b = points[l]!;

      if (
        p.x >= Math.min(a.x, b.x) &&
        p.x <= Math.max(a.x, b.x) &&
        p.y >= Math.min(a.y, b.y) &&
        p.y <= Math.max(a.y, b.y)
      ) {
        count++;
      }
    }
  });

  return count;
}

/** How many pairs of legs that do not follow one another cross at a point inside both of them. */
function crossings(points: readonly Point[]): number {
  let count = 0;

  for (let i = 1; i < points.length; i++) {
    for (let j = i + 2; j < points.length; j++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const c = points[j - 1]!;
      const d = points[j]!;
      const [h0, h1, v0, v1] = a.y === b.y ? [a, b, c, d] : [c, d, a, b];

      if (
        h0.y === h1.y &&
        v0.x === v1.x &&
        v0.x > Math.min(h0.x, h1.x) &&
        v0.x < Math.max(h0.x, h1.x) &&
        h0.y > Math.min(v0.y, v1.y) &&
        h0.y < Math.max(v0.y, v1.y)
      ) {
        count++;
      }
    }
  }

  return count;
}

/**
 * What a line has that is wrong with it besides hairpins: whether it runs over itself, how many of its
 * legs go through a box, how many of the bends it does not pass, how often it touches itself and how
 * many times it crosses itself. `separated` compares the counts one by one, so the order does not matter.
 */
function flaws(points: readonly Point[], bends: readonly Point[], boxes: readonly Box[]): number[] {
  return [
    runsOverItself(points) ? 1 : 0,
    points.filter((b, i) => i > 0 && boxes.some((box) => crosses(box, points[i - 1]!, b))).length,
    bends.filter((p) => !lies(points, p)).length,
    touches(points),
    crossings(points),
  ];
}

/** The most legs `separated` moves for one line; each move takes one hairpin away at least. */
const MOST_MOVES = 8;

/**
 * The line without its hairpins (see `hairpins`): of the two legs of the first one, the leg that leaves
 * the fewest hairpins, then the shortest line, is moved sideways until it is a grid step from the other.
 * A line without a hairpin is returned as it is. A leg is moved only when the line then breaks nothing
 * that it did not break before (it does not run over itself, nor through the `boxes`, nor touch or cross
 * itself more, and passes every bend it passed), and when the line has then fewer hairpins; otherwise the line
 * stays as it was, a hairpin and all: P1 to P4 are worth more than the step.
 */
function separated(points: Point[], bends: readonly Point[], boxes: readonly Box[]): Point[] {
  let line = points;

  for (let move = 0; move < MOST_MOVES; move++) {
    const pairs = hairpins(line);
    const first = pairs[0];

    if (first === undefined) {
      return line;
    }

    const worse = flaws(line, bends, boxes);
    let best: { line: Point[]; left: number; length: number } | null = null;

    for (const [k, other] of [
      [first[0], first[1]],
      [first[1], first[0]],
    ] as const) {
      const a = line[k]!;
      const vertical = a.x === line[k + 1]!.x;
      const from = vertical ? a.x : a.y;
      const side = vertical ? line[other]!.x : line[other]!.y;
      const moved = shifted(line, k, side + Math.sign(from - side) * SNAP_STEP);

      if (moved === null || flaws(moved, bends, boxes).some((n, i) => n > worse[i]!)) {
        continue;
      }

      const left = hairpins(moved).length;

      if (left >= pairs.length) {
        continue;
      }

      const length = polylineLength(moved);

      if (best === null || left < best.left || (left === best.left && length < best.length)) {
        best = { line: moved, left, length };
      }
    }

    if (best === null) {
      return line;
    }

    line = best.line;
  }

  return line;
}

/** Whether two legs of the line lie on one line and share a stretch. */
function runsOverItself(points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const c = points[j - 1]!;
      const d = points[j]!;
      const horizontal = a.y === b.y && c.y === d.y && a.y === c.y;
      const vertical = a.x === b.x && c.x === d.x && a.x === c.x;

      if (
        horizontal &&
        Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) >
          Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x))
      ) {
        return true;
      }

      if (
        vertical &&
        Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) >
          Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y))
      ) {
        return true;
      }
    }
  }

  return false;
}

/** Drops repeated points, then the points that sit on a straight run (same x or same y on both sides). */
function simplify(raw: readonly Point[]): Point[] {
  const distinct: Point[] = [];

  for (const p of raw) {
    const prev = distinct[distinct.length - 1];

    if (prev === undefined || prev.x !== p.x || prev.y !== p.y) {
      distinct.push(p);
    }
  }

  const out: Point[] = [];

  for (let i = 0; i < distinct.length; i++) {
    const p = distinct[i];

    if (p === undefined) {
      continue;
    }

    const prev = out[out.length - 1];
    const next = distinct[i + 1];
    // on a straight run in the same direction; a point where the line turns back on itself stays,
    // so that the line still passes through a bend the user put there
    const straight =
      prev !== undefined &&
      next !== undefined &&
      ((prev.x === p.x && p.x === next.x && (p.y - prev.y) * (next.y - p.y) > 0) ||
        (prev.y === p.y && p.y === next.y && (p.x - prev.x) * (next.x - p.x) > 0));

    if (!straight) {
      out.push(p);
    }
  }

  return out;
}

function toPath(points: readonly Point[], radius: number): string {
  const first = points[0];

  if (first === undefined) {
    return '';
  }

  let path = `M ${first.x} ${first.y}`;

  for (let i = 1; i < points.length; i++) {
    const p = points[i];

    if (p === undefined) {
      continue;
    }

    const prev = points[i - 1];
    const next = points[i + 1];

    if (prev === undefined || next === undefined || !(radius > 0)) {
      path += ` L ${p.x} ${p.y}`;
      continue;
    }

    const turnsRight = (prev.x === p.x) !== (p.x === next.x);

    if (!turnsRight) {
      path += ` L ${p.x} ${p.y}`;
      continue;
    }

    const size = Math.min(legLength(prev, p) / 2, legLength(p, next) / 2, radius);
    const inX = Math.sign(p.x - prev.x);
    const inY = Math.sign(p.y - prev.y);
    const outX = Math.sign(next.x - p.x);
    const outY = Math.sign(next.y - p.y);

    path += ` L ${p.x - inX * size} ${p.y - inY * size} Q ${p.x} ${p.y} ${p.x + outX * size} ${p.y + outY * size}`;
  }

  return path;
}

/** The point halfway along the polyline by length. */
export function middle(points: readonly Point[]): { labelX: number; labelY: number } {
  let rest = polylineLength(points) / 2;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];

    if (a === undefined || b === undefined) {
      continue;
    }

    const length = legLength(a, b);

    if (rest <= length && length > 0) {
      const t = rest / length;

      return { labelX: a.x + (b.x - a.x) * t, labelY: a.y + (b.y - a.y) * t };
    }

    rest -= length;
  }

  return { labelX: points[0]?.x ?? 0, labelY: points[0]?.y ?? 0 };
}

/** The length of the polyline through the points, its horizontal and vertical legs added up. */
export function polylineLength(points: readonly Point[]): number {
  let total = 0;

  for (let i = 1; i < points.length; i++) {
    total += legLength(points[i - 1], points[i]);
  }

  return total;
}

/** The length of a horizontal or vertical leg. */
function legLength(a: Point | undefined, b: Point | undefined): number {
  return a === undefined || b === undefined ? 0 : Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
}
