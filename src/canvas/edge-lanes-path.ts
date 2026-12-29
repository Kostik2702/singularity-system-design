import type { EdgeLane, EdgeLanePath } from '../common/types/canvas/edge-lanes';
import type { OrthogonalPath, PathAnchor } from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import { middle, parallelPath } from './edge-path';
import { NODE_HEIGHT, SNAP_STEP, SPACING_STEP } from './metrics';
import { smoothStepCorners } from './xyflow-adapter';

/**
 * The farthest a line is moved off the middle of a side: the end must stay on the side of its node, and
 * the nodes are `NODE_HEIGHT` high on their left and right sides. A group of more than 5 edges does not
 * get farther apart: its outer lines share a lane.
 */
const MOST_SHIFT = NODE_HEIGHT / 2 - SNAP_STEP / 2;

/**
 * How far the line of the edge is moved off the one it would have alone, to its right hand as it runs
 * from source to target, in px; 0 for the middle of an odd group. A step between lanes is `SNAP_STEP`, so
 * a group of an even size is centred with half a step either way: the lines stay a grid step apart and
 * symmetric about the handle, which does not lie on a grid line itself (a node is `NODE_HEIGHT` high).
 */
export function laneShift({ index, count, reversed }: EdgeLane): number {
  const lane = Math.max(-MOST_SHIFT, Math.min(MOST_SHIFT, (index - (count - 1) / 2) * SNAP_STEP));

  if (lane === 0) {
    return 0;
  }

  // the same lines are on the other hand of an edge that runs the other way
  return reversed ? -lane : lane;
}

/** The height of a name of one line, in spacing steps. */
const LANE_LABEL_STEPS = 7;

/**
 * The height a name of one line takes (12 px of text at 1.4 line height, 4 px of padding and a 1 px
 * frame on each side, to a multiple of the 4 px step); the names of one pair are this far apart at least,
 * on the height, whatever their width is. A name of several lines may still reach the next.
 */
export const LANE_LABEL_PITCH = LANE_LABEL_STEPS * SPACING_STEP;

/**
 * The height a name of the measured `height` takes in the row of the names of a pair: its own height and
 * 1 px of air, and never less than a name of one line (`LANE_LABEL_PITCH`, which already holds that air).
 * Not measured (`undefined`, or 0 for a name not drawn yet) is taken for a name of one line.
 */
function labelSlot(height: number | undefined): number {
  return Math.max(LANE_LABEL_PITCH, height ? Math.ceil(height) + 1 : 0);
}

/**
 * The line `points` (right-angled, without a turn back) with each leg moved `shift` to its right hand: a
 * parallel of it, so that the corners stay corners and the two ends slide along the sides they are on.
 * `null` when a leg would shrink to nothing or turn inside out, or the line turns back on itself.
 */
export function offsetPolyline(points: readonly Point[], shift: number): Point[] | null {
  const n = points.length;

  if (n < 2) {
    return null;
  }

  const headings = legHeadings(points);
  const out = headings === null ? null : movedCorners(points, headings, shift);

  if (headings === null || out === null || !keepsHeadings(out, headings)) {
    return null;
  }

  return out;
}

/** The direction of each leg of the line; `null` when a leg has no length or is not right-angled. */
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

/** Every corner moved `shift` to the right hand of its two legs; `null` when the line turns back on itself. */
function movedCorners(
  points: readonly Point[],
  headings: readonly Point[],
  shift: number,
): Point[] | null {
  const count = points.length;
  // the right hand of a leg on the screen, where y runs down: east -> south
  const right = (heading: Point): Point => ({ x: -heading.y, y: heading.x });
  const out: Point[] = [];

  for (let i = 0; i < count; i++) {
    const arriving = i > 0 ? right(headings[i - 1]!) : { x: 0, y: 0 };
    const leaving = i < count - 1 ? right(headings[i]!) : { x: 0, y: 0 };
    const isInner = i > 0 && i < count - 1;

    if (isInner && areOpposite(arriving, leaving)) {
      return null;
    }

    out.push({
      x: points[i]!.x + (arriving.x + leaving.x) * shift,
      y: points[i]!.y + (arriving.y + leaving.y) * shift,
    });
  }

  return out;
}

function areOpposite(one: Point, other: Point): boolean {
  return one.x === -other.x && one.y === -other.y;
}

/** Whether every leg of `moved` still runs the way of its heading: none has shrunk to nothing or turned inside out. */
function keepsHeadings(moved: readonly Point[], headings: readonly Point[]): boolean {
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
 * The line of an edge that has a lane, and where its name goes: the line React Flow's `smoothstep` draws
 * for the edge alone, moved by `laneShift` (`offsetPolyline`), the way `orthogonalPath` draws a line. A
 * line that cannot be moved (a leg too short, or it would break a rule of `orthogonalPath` that the line
 * kept alone, see `parallelPath`) stays where it was: the lane does without a line of its own.
 *
 * The names of the lines are put apart on the height: the middle of each line by length, from the top
 * down, is moved down as far as it takes for the two boxes to touch (the centres half of the one's
 * height plus half of the other's apart, `labelSlot`), the whole row then moved back so that it is
 * centred on where the names were. `heights` is the measured height of the name of each lane, by lane
 * index; a name not measured takes the place of one line. Every edge of the pair works out the names of
 * all of its lanes the same way, so the names do not depend on which of them is asked.
 */
export function lanePath(
  source: PathAnchor,
  target: PathAnchor,
  lane: EdgeLane,
  cornerRadius: number,
  heights: readonly number[] = [],
): EdgeLanePath {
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

/**
 * The height of the name of each lane, by lane index, with the whole row already moved back by `drift`
 * (the mean move, rounded) so that it stays centred on where the names were; see `lanePath`.
 */
function spreadNames(
  middles: readonly Pick<OrthogonalPath, 'labelX' | 'labelY'>[],
  heights: readonly number[],
): number[] {
  const order = middles
    .map((_, index) => index)
    .sort(
      (a, b) =>
        middles[a]!.labelY - middles[b]!.labelY || middles[a]!.labelX - middles[b]!.labelX || a - b,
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
