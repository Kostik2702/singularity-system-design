import type {
  EdgeLane,
  EdgeLanePath,
  LaneDrawing,
} from '@/common/types/canvas/edge-path/edge-lanes';
import type { LineEnds, OrthogonalPath } from '@/common/types/canvas/edge-path/edge-path';
import type { Point } from '@/common/types/canvas/point';
import { NODE_HEIGHT, SNAP_STEP, SPACING_STEP } from '@/canvas/metrics';
import { smoothStepCorners } from '@/canvas/xyflow-adapter';
import { middle, parallelPath } from './edge-path';

/**
 * The end of a line must stay on the side of its node, `NODE_HEIGHT` high. In a group of more than 5 edges
 * the outer lines share a lane.
 */
const MOST_SHIFT = NODE_HEIGHT / 2 - SNAP_STEP / 2;

/**
 * To the right hand of a line running from source to target, in px. An even group is centred with half a step
 * either way: the handle does not lie on a grid line. See docs/code/canvas-lines.md.
 */
export function laneShift({ index, count, isReversed }: EdgeLane): number {
  const lane = Math.max(-MOST_SHIFT, Math.min(MOST_SHIFT, (index - (count - 1) / 2) * SNAP_STEP));

  if (lane === 0) {
    return 0;
  }

  // The same lines are on the other hand of an edge that runs the other way
  return isReversed ? -lane : lane;
}

const LANE_LABEL_STEPS = 7;

/**
 * A name of one line: 12 px text at 1.4 line height, 4 px padding and 1 px frame each side, rounded to the
 * 4 px step. The names of one pair are at least this far apart; a name of several lines may reach the next.
 */
export const LANE_LABEL_PITCH = LANE_LABEL_STEPS * SPACING_STEP;

/** 1 px of air on a measured name; a name not measured or not drawn yet counts as one line. */
function labelSlot(height: number | undefined): number {
  return Math.max(LANE_LABEL_PITCH, height ? Math.ceil(height) + 1 : 0);
}

/** The corners stay corners. `null` when a leg would shrink or turn inside out, or the line turns back on itself. */
export function offsetPolyline(points: readonly Point[], shift: number): Point[] | null {
  const count = points.length;

  if (count < 2) {
    return null;
  }

  const headings = legHeadings(points);
  const out = headings === null ? null : movedCorners(points, headings, shift);

  if (headings === null || out === null || !hasKeptHeadings(out, headings)) {
    return null;
  }

  return out;
}

/** `null` when a leg has no length or is not right-angled. */
function legHeadings(points: readonly Point[]): Point[] | null {
  const headings: Point[] = [];

  for (let i = 1; i < points.length; i++) {
    const dx = Math.sign(points[i]!.x - points[i - 1]!.x);
    const dy = Math.sign(points[i]!.y - points[i - 1]!.y);

    if ((dx === 0) === (dy === 0)) {
      return null;
    }

    headings.push({ x: dx, y: dy });
  }

  return headings;
}

/** `null` when the line turns back on itself. */
function movedCorners(
  points: readonly Point[],
  headings: readonly Point[],
  shift: number,
): Point[] | null {
  const count = points.length;
  // The right hand of a leg on the screen, where y runs down: east -> south
  const right = (heading: Point): Point => ({ x: -heading.y, y: heading.x });
  const out: Point[] = [];

  for (let i = 0; i < count; i++) {
    const arriving = i > 0 ? right(headings[i - 1]!) : { x: 0, y: 0 };
    const leaving = i < count - 1 ? right(headings[i]!) : { x: 0, y: 0 };
    const isInner = i > 0 && i < count - 1;

    if (isInner && isOpposite(arriving, leaving)) {
      return null;
    }

    out.push({
      x: points[i]!.x + (arriving.x + leaving.x) * shift,
      y: points[i]!.y + (arriving.y + leaving.y) * shift,
    });
  }

  return out;
}

function isOpposite(one: Point, other: Point): boolean {
  return one.x === -other.x && one.y === -other.y;
}

function hasKeptHeadings(moved: readonly Point[], headings: readonly Point[]): boolean {
  for (let i = 1; i < moved.length; i++) {
    const heading = headings[i - 1]!;

    if (
      Math.sign(moved[i]!.x - moved[i - 1]!.x) !== heading.x ||
      Math.sign(moved[i]!.y - moved[i - 1]!.y) !== heading.y
    ) {
      return false;
    }
  }

  return true;
}

/**
 * A line that cannot be moved keeps the place it has alone. Every edge of the pair places the names of all
 * lanes the same way, so they do not depend on which edge is asked. See docs/code/canvas-lines.md.
 */
export function lanePath(ends: LineEnds, lane: EdgeLane, drawing: LaneDrawing): EdgeLanePath {
  const { source, target } = ends;
  const { cornerRadius, heights = [] } = drawing;
  const base = smoothStepCorners(source, target);
  const shift = laneShift(lane);
  const moved = shift === 0 ? null : offsetPolyline(base, shift);
  const drawn = moved === null ? null : parallelPath({ source, target, base }, moved, cornerRadius);
  const middles = Array.from({ length: lane.count }, (_, index) => {
    const own = laneShift({ ...lane, index });

    return middle((own === 0 ? null : offsetPolyline(base, own)) ?? base);
  });
  const names = spreadNames(middles, heights);

  return {
    path: drawn?.path ?? null,
    points: drawn?.points ?? base,
    labelX: middles[lane.index]!.labelX,
    labelY: names[lane.index]!,
  };
}

/** `drift` is the mean move of the row: taking it off keeps the names centred where they were. */
function spreadNames(
  middles: readonly Pick<OrthogonalPath, 'labelX' | 'labelY'>[],
  heights: readonly number[],
): number[] {
  const order = middles
    .map((_, index) => index)
    .sort(
      (left, right) =>
        middles[left]!.labelY - middles[right]!.labelY ||
        middles[left]!.labelX - middles[right]!.labelX ||
        left - right,
    );
  const spread = new Map<number, number>();
  let floor = -Infinity;
  let slot = 0;

  for (const index of order) {
    const own = labelSlot(heights[index]);

    floor = Math.max(middles[index]!.labelY, floor + (slot + own) / 2);
    slot = own;
    spread.set(index, floor);
  }

  let sum = 0;

  for (const index of order) {
    sum = sum + spread.get(index)! - middles[index]!.labelY;
  }

  const drift = Math.round(sum / middles.length);

  return middles.map((_, index) => spread.get(index)! - drift);
}
