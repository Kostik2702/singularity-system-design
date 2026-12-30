import { useEffect, useRef, type MouseEvent } from 'react';
import type { Point } from '@/common/types/canvas/point';
import type {
  EdgeLabelBox,
  GhostLeg,
  WaypointGhostsProps,
} from '@/common/types/canvas/waypoints/waypoint-ghosts';
import { useTranslation } from '@/i18n';
import { HANDLE_SIZE, SNAP_STEP, SPACING_STEP, snapToGrid } from '@/canvas/metrics';

/** The radius of the click area of a ghost and a step of air, so that it takes no click meant for the name. */
const CLEARANCE = HANDLE_SIZE + SPACING_STEP;
const END_MARGIN = HANDLE_SIZE / 2;

/**
 * One per leg, snapped along it, so a click puts the bend exactly there. It moves aside of a name lying over
 * the middle; a leg with no free place has none.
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

/** Null for a leg that is neither level nor upright. */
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

/** Undefined when the leg has no free place. */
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

function isUnderName(label: EdgeLabelBox, leg: GhostLeg, place: number): boolean {
  const x = leg.isHorizontal ? place : leg.cross;
  const y = leg.isHorizontal ? leg.cross : place;

  return (
    Math.abs(x - label.x) < label.width / 2 + CLEARANCE &&
    Math.abs(y - label.y) < label.height / 2 + CLEARANCE
  );
}

/** A double click meant for the line under the ghost must make one bend, not two. */
export const GHOST_CLICK_DELAY = 250;

// A ghost that would lie in the area of a handle is left out: the handle is what the pointer must find there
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

// Two legs that double back over each other have the same middle: the coordinates alone are no key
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
 * Not reached by Tab, and with their own test id, so that the count of handles stays the count of bends.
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

  // A ghost that goes away (the edge is deselected) takes its waiting click with it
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
