import { useEffect, useRef, type MouseEvent } from 'react';
import type { Point } from '../common/types/canvas/point';
import type {
  EdgeLabelBox,
  GhostLeg,
  WaypointGhostsProps,
} from '../common/types/canvas/waypoint-ghosts';
import { useTranslation } from '../i18n';
import { HANDLE_SIZE, SNAP_STEP, SPACING_STEP, snapToGrid } from './metrics';

/**
 * How near a ghost may come to the box of the name: the radius of its area of click (`HANDLE_SIZE`, the
 * transparent circle that counts as the ghost for the pointer) and a step of air, so that the area does
 * not take a click meant for the name.
 */
const CLEARANCE = HANDLE_SIZE + SPACING_STEP;
/** How near a ghost may come to either end of its leg. */
const END_MARGIN = HANDLE_SIZE / 2;

/**
 * Where the ghosts of bends stand on the line `points` (the corners of the polyline, the ends included):
 * one per leg, in the middle of it snapped to the grid along the leg, so a click puts the bend exactly
 * there. When the name lies over the middle, the ghost moves along the leg to the nearest free place of
 * the grid, to either side of the name; a leg with no such place (it is shorter than the name, or too
 * short to hold a ghost) has none.
 */
export function ghostPositions(points: readonly Point[], label: EdgeLabelBox | null): Point[] {
  const ghosts: Point[] = [];
  let previous: Point | undefined;

  for (const point of points) {
    const leg = previous === undefined ? null : legOf(previous, point);
    const place = leg === null ? undefined : placeOnLeg(leg, label);

    if (leg !== null && place !== undefined) {
      ghosts.push(pointOnLeg(leg, place));
    }

    previous = point;
  }

  return ghosts;
}

/** The leg from `start` to `end`; null for one that is neither level nor upright. */
function legOf(start: Point, end: Point): GhostLeg | null {
  if (start.y === end.y) {
    return { isHorizontal: true, cross: start.y, from: start.x, to: end.x };
  }

  if (start.x === end.x) {
    return { isHorizontal: false, cross: start.x, from: start.y, to: end.y };
  }

  return null;
}

function pointOnLeg({ isHorizontal, cross }: GhostLeg, place: number): Point {
  return isHorizontal ? { x: place, y: cross } : { x: cross, y: place };
}

/** The coordinate along the leg where its ghost stands; undefined when the leg has no free place. */
function placeOnLeg(leg: GhostLeg, label: EdgeLabelBox | null): number | undefined {
  const lowest = Math.min(leg.from, leg.to) + END_MARGIN;
  const highest = Math.max(leg.from, leg.to) - END_MARGIN;

  if (lowest > highest) {
    return undefined;
  }

  const halfway = (Math.min(leg.from, leg.to) + Math.max(leg.from, leg.to)) / 2;
  const free = candidatesOf(leg, halfway, label)
    .filter((place) => place >= lowest && place <= highest)
    .filter((place) => label === null || !isUnderName(label, leg, place))
    .sort((first, second) => Math.abs(first - halfway) - Math.abs(second - halfway));

  return free[0];
}

/** The places to try: the middle of the leg and, where the name lies over the leg, one on each side of it. */
function candidatesOf(leg: GhostLeg, halfway: number, label: EdgeLabelBox | null): number[] {
  const candidates = [snapToGrid(halfway)];

  if (label === null) {
    return candidates;
  }

  const [centre, across, along] = leg.isHorizontal
    ? [label.y, label.height, label.width]
    : [label.x, label.width, label.height];

  if (Math.abs(leg.cross - centre) < across / 2 + CLEARANCE) {
    const middle = leg.isHorizontal ? label.x : label.y;

    candidates.push(
      Math.floor((middle - along / 2 - CLEARANCE) / SNAP_STEP) * SNAP_STEP,
      Math.ceil((middle + along / 2 + CLEARANCE) / SNAP_STEP) * SNAP_STEP,
    );
  }

  return candidates;
}

/** Whether a ghost at `place` along the leg touches the box of the name (with the clearance). */
function isUnderName(label: EdgeLabelBox, leg: GhostLeg, place: number): boolean {
  const x = leg.isHorizontal ? place : leg.cross;
  const y = leg.isHorizontal ? leg.cross : place;

  return (
    Math.abs(x - label.x) < label.width / 2 + CLEARANCE &&
    Math.abs(y - label.y) < label.height / 2 + CLEARANCE
  );
}

/**
 * How long a click waits for the second click of a double click, which is a double click on the line
 * under the ghost and not two clicks on the ghost: one bend, at the point of the click.
 */
export const GHOST_CLICK_DELAY = 250;

// a ghost that would lie in the area of a handle is left out: the handle is what the pointer must find there
function shownGhosts(
  points: readonly Point[],
  waypoints: readonly Point[],
  label: EdgeLabelBox | null,
): Point[] {
  return ghostPositions(points, label).filter(
    (ghost) =>
      !waypoints.some(
        (waypoint) => Math.hypot(waypoint.x - ghost.x, waypoint.y - ghost.y) < HANDLE_SIZE,
      ),
  );
}

// two legs that double back over each other have the same middle: the coordinates alone are no key
function ghostKeys(ghosts: readonly Point[]): string[] {
  const seen = new Map<string, number>();

  return ghosts.map((ghost) => {
    const at = `${ghost.x},${ghost.y}`;
    const count = seen.get(at) ?? 0;

    seen.set(at, count + 1);

    return `${at}#${count}`;
  });
}

/**
 * The hollow circles on the legs of the selected edge that say it bends: a click on one adds a bend
 * there. They are drawn in the edge's own SVG like the handles, are not reached by Tab, and are no
 * handles (their own test id), so the count of handles stays the count of bends.
 */
export function WaypointGhosts({
  edgeId,
  points,
  waypoints,
  label,
  onAdd,
  onDoubleClick,
}: WaypointGhostsProps) {
  const { t } = useTranslation();
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (pending.current !== null) {
      clearTimeout(pending.current);
    }

    pending.current = null;
  };

  // a ghost that goes away (the edge is deselected) takes its waiting click with it
  useEffect(() => cancel, []);

  const ghosts = shownGhosts(points, waypoints, label);
  const keys = ghostKeys(ghosts);

  const handleClick = (event: MouseEvent<SVGGElement>, point: Point) => {
    event.stopPropagation();
    cancel();

    if (event.detail > 1) {
      return;
    }

    pending.current = setTimeout(() => {
      pending.current = null;
      onAdd(point);
    }, GHOST_CLICK_DELAY);
  };

  const handleDoubleClick = (event: MouseEvent<SVGGElement>) => {
    event.stopPropagation();
    cancel();
    onDoubleClick(event);
  };

  return (
    <>
      {ghosts.map((point, index) => (
        <g
          key={keys[index]}
          data-testid="canvas-waypoint-ghost"
          data-edge-id={edgeId}
          data-ghost-index={index}
          role="button"
          aria-label={t('editor.canvas.addBend')}
          className="nopan nodrag nokey group cursor-copy outline-none"
          style={{ pointerEvents: 'all' }}
          transform={`translate(${point.x} ${point.y})`}
          onClick={(event) => handleClick(event, point)}
          onDoubleClick={handleDoubleClick}
        >
          <circle r={HANDLE_SIZE} fill="transparent" />
          <circle
            r={HANDLE_SIZE / 2}
            className="fill-node stroke-accent stroke-2 opacity-70 group-hover:fill-accent group-hover:opacity-100"
          />
        </g>
      ))}
    </>
  );
}
