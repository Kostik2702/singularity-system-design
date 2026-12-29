import { useEffect, useRef, type MouseEvent } from 'react';
import { useTranslation } from '../i18n';
import { HANDLE_SIZE, SNAP_STEP, SPACING_STEP, snapToGrid } from './metrics';
import type { Point } from './point';

/** The box of an edge's name on the sheet: its middle and its size. */
export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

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
export function ghostPositions(points: readonly Point[], label: LabelBox | null): Point[] {
  const ghosts: Point[] = [];

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const horizontal = a.y === b.y;

    if (!horizontal && a.x !== b.x) {
      continue;
    }

    const [from, to] = horizontal ? [a.x, b.x] : [a.y, b.y];
    const lo = Math.min(from, to) + END_MARGIN;
    const hi = Math.max(from, to) - END_MARGIN;

    if (lo > hi) {
      continue;
    }

    const mid = (Math.min(from, to) + Math.max(from, to)) / 2;
    const candidates = [snapToGrid(mid)];

    if (label !== null) {
      const cross = horizontal ? a.y : a.x;
      const [centre, across, along] = horizontal
        ? [label.y, label.height, label.width]
        : [label.x, label.width, label.height];

      if (Math.abs(cross - centre) < across / 2 + CLEARANCE) {
        const middle = horizontal ? label.x : label.y;

        candidates.push(
          Math.floor((middle - along / 2 - CLEARANCE) / SNAP_STEP) * SNAP_STEP,
          Math.ceil((middle + along / 2 + CLEARANCE) / SNAP_STEP) * SNAP_STEP,
        );
      }
    }

    const free = candidates
      .filter((t) => t >= lo && t <= hi)
      .filter((t) => label === null || !coveredBy(label, horizontal, horizontal ? a.y : a.x, t))
      .sort((m, n) => Math.abs(m - mid) - Math.abs(n - mid));
    const t = free[0];

    if (t !== undefined) {
      ghosts.push(horizontal ? { x: t, y: a.y } : { x: a.x, y: t });
    }
  }

  return ghosts;
}

/** Whether a ghost at `t` along a leg at `cross` touches the box of the name (with the clearance). */
function coveredBy(label: LabelBox, horizontal: boolean, cross: number, t: number): boolean {
  const x = horizontal ? t : cross;
  const y = horizontal ? cross : t;

  return (
    Math.abs(x - label.x) < label.width / 2 + CLEARANCE &&
    Math.abs(y - label.y) < label.height / 2 + CLEARANCE
  );
}

export interface WaypointGhostsProps {
  edgeId: string;
  /** The corners of the line as it is drawn, the ends included. */
  points: readonly Point[];
  /** The bends the edge has: a ghost never stands on one of them. */
  waypoints: readonly Point[];
  label: LabelBox | null;
  /** A ghost was clicked: a bend is to be added at its place. */
  onAdd: (at: Point) => void;
  /** A ghost was double clicked: the bend goes where the click fell, as for a double click on the line. */
  onDoubleClick: (event: MouseEvent) => void;
}

/**
 * How long a click waits for the second click of a double click, which is a double click on the line
 * under the ghost and not two clicks on the ghost: one bend, at the point of the click.
 */
export const GHOST_CLICK_DELAY = 250;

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
  // a ghost that would lie in the area of a handle is left out: the handle is what the pointer must find there
  const ghosts = ghostPositions(points, label).filter(
    (g) => !waypoints.some((w) => Math.hypot(w.x - g.x, w.y - g.y) < HANDLE_SIZE),
  );
  // two legs that double back over each other have the same middle: the coordinates alone are no key
  const seen = new Map<string, number>();
  const keys = ghosts.map((g) => {
    const at = `${g.x},${g.y}`;
    const n = seen.get(at) ?? 0;

    seen.set(at, n + 1);

    return `${at}#${n}`;
  });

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
          onClick={(event: MouseEvent<SVGGElement>) => {
            event.stopPropagation();
            cancel();

            if (event.detail > 1) {
              return;
            }

            pending.current = setTimeout(() => {
              pending.current = null;
              onAdd(point);
            }, GHOST_CLICK_DELAY);
          }}
          onDoubleClick={(event: MouseEvent<SVGGElement>) => {
            event.stopPropagation();
            cancel();
            onDoubleClick(event);
          }}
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
