import type {
  AloneLine,
  BentLine,
  PathAnchor,
  OrthogonalPath,
  RouteSearchSpent,
} from '@/common/types/canvas/edge-path';
import type { Point } from '@/common/types/canvas/point';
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
 * The line with manual bends: right angles only, straight out of the source and into the target, outside both
 * nodes, never back over itself. The plain line stays while it keeps these rules.
 * See docs/code/canvas-lines.md.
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

/** The order of the tries is the order of preference. */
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
 * For a line with no way round the handle rings: it goes round just the bodies, even running over itself,
 * as a line through a node is worse. See docs/code/canvas-lines.md.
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
 * No search and no check of the rules: for a line whose ends or bends are moving right now. It costs
 * nothing, and it is not always the line `orthogonalPath` gives once they stop.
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

/** The moved line is drawn only when it breaks no rule `base` kept; `null` means the edge keeps `base`. */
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

/** In order: leaving, entering, going through a node, running over itself, hairpins. */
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
