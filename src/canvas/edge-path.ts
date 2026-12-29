import type {
  AloneLine,
  BentLine,
  PathAnchor,
  OrthogonalPath,
  RouteSearchSpent,
} from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import { goesThroughNode } from './edge-path-boxes';
import { directRoute } from './edge-path-direct';
import {
  HEADING_COUNT,
  heads,
  legLength,
  middle,
  OUT,
  runsOverItself,
  simplify,
} from './edge-path-legs';
import { hairpins } from './edge-path-hairpins';
import { MORE_STEPS, MOST_LINE_STEPS, MOST_STEPS, routed } from './edge-path-routed';

export { middle, polylineLength } from './edge-path-legs';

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
  const points = keepsRules(direct, source, target)
    ? direct
    : reroutedLine({ source, target, waypoints }, direct);

  return { path: toPath(points, cornerRadius), points, ...middle(points) };
}

/** The line looked for again when the plain one breaks a rule; the order of the tries is the order of preference. */
function reroutedLine(line: BentLine, direct: Point[]): Point[] {
  const spent: RouteSearchSpent = { exhausted: false, plain: null, total: 0 };
  const found =
    routed(line, { isSolid: true, hasLanes: false, most: MOST_STEPS }, spent) ??
    routed(line, { isSolid: true, hasLanes: true, most: MORE_STEPS }, spent);

  if (found !== null) {
    return found;
  }

  if (spent.exhausted && spent.plain !== null) {
    return spent.plain;
  }

  return withoutRings(line, direct, spent);
}

/**
 * The line for one that has no way round the nodes with their handle rings in the way: looked for with
 * nothing in the way. When that goes through the body of a node, it is looked for again with just the
 * bodies in the way, with the steps one line has left; the first way found stays when it runs over
 * itself, as a line through a node is worse. Where there is no way at all, the line through the node
 * stays.
 */
function withoutRings(line: BentLine, direct: Point[], spent: RouteSearchSpent): Point[] {
  const { source, target } = line;
  const open = routed(line, { isSolid: false, hasLanes: true, most: MOST_STEPS }, spent) ?? direct;

  if (!goesThroughNode(open, source, target)) {
    return open;
  }

  // the steps this line has left of what one line may take; the way found stays out of `spent`
  const left = MOST_LINE_STEPS - spent.total;

  if (left <= 0) {
    return open;
  }

  const round: RouteSearchSpent = { exhausted: false, plain: null, total: 0 };
  const bodiesOnly = { isSolid: true, isBodiesOnly: true };
  const plain = routed(line, { ...bodiesOnly, hasLanes: false, most: left }, round);

  if (plain !== null) {
    return plain;
  }

  const lanes =
    left > round.total
      ? routed(line, { ...bodiesOnly, hasLanes: true, most: left - round.total }, round)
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
 * The line `shifted`, a parallel of the line `base` an automatic edge has alone (edge-lanes-path.ts), drawn the
 * way `orthogonalPath` draws its lines. It is drawn only when it breaks no rule `base` kept: it leaves and
 * enters straight, keeps out of the bodies of the nodes, does not run over itself and has no hairpin
 * (SSD-380) where `base` had none; otherwise `null`, and the edge keeps `base`.
 */
export function parallelPath(
  alone: AloneLine,
  shifted: readonly Point[],
  cornerRadius = 0,
): OrthogonalPath | null {
  const { source, target, base } = alone;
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
    heads(points[n - 2]!, points[n - 1]!, (OUT[target.side] + 2) % HEADING_COUNT) ? 0 : 1,
    goesThroughNode(points, source, target) ? 1 : 0,
    runsOverItself(points) ? 1 : 0,
    hairpins(points).length,
  ];
}

/** Whether the line leaves the source and enters the target straight and from outside, keeps out of the bodies of both nodes and never runs over itself. */
function keepsRules(points: readonly Point[], source: PathAnchor, target: PathAnchor): boolean {
  const n = points.length;

  if (n < 2) {
    return false;
  }

  if (!heads(points[0]!, points[1]!, OUT[source.side])) {
    return false;
  }

  if (!heads(points[n - 2]!, points[n - 1]!, (OUT[target.side] + 2) % HEADING_COUNT)) {
    return false;
  }

  return !goesThroughNode(points, source, target) && !runsOverItself(points);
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
