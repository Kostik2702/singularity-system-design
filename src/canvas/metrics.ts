/**
 * The only place with numbers React Flow needs as numbers. Every one is a multiple of the design
 * system's step (`--spacing`), except the line weights, the radius of a background dot and the corner
 * radius of an edge (React Flow's own default); metrics.test.ts ties them to tokens.css.
 */
export const SPACING_STEP = 4;

/** 46 steps. */
export const NODE_WIDTH = 46 * SPACING_STEP;
/** 16 steps; the same value as `--spacing-node`. */
export const NODE_HEIGHT = 16 * SPACING_STEP;
/** A note is taller than a node: 22 steps. */
export const NOTE_HEIGHT = 22 * SPACING_STEP;
/** Node positions snap to this grid: 3 steps. */
export const SNAP_STEP = 3 * SPACING_STEP;
/** How far from the origin of the sheet a node's corner and a bend can be taken, on each axis. */
export const SHEET_LIMIT = 8000;
/** The last place of the grid inside that limit. */
export const SHEET_LAST = Math.floor(SHEET_LIMIT / SNAP_STEP) * SNAP_STEP;
/** Side of a connection point: 3 steps (`size-3` on the handle in schema-node.tsx). */
export const HANDLE_SIZE = 3 * SPACING_STEP;
/** Distance between the background dots: 6 steps. */
export const DOT_GAP = 6 * SPACING_STEP;
/** Radius of a background dot, in px at 100%. */
export const DOT_RADIUS = 1;

/** Dash and gap of a dashed edge: 2 and 1 steps. */
export const EDGE_DASH = `${2 * SPACING_STEP} ${SPACING_STEP}`;
/** Line weights, not layout: a plain edge, and one that is selected or being drawn. */
export const EDGE_STROKE = 2;
export const EDGE_STROKE_SELECTED = 3;
/** How far the loop of an edge from a node to itself reaches out of the node: 10 steps. */
export const SELF_LOOP_REACH = 10 * SPACING_STEP;
/** Rounding of the corners of that loop: 2 steps. */
export const SELF_LOOP_RADIUS = 2 * SPACING_STEP;
/**
 * Rounding of the corners of an edge: the automatic one (`getSmoothStepPath`'s `borderRadius`) and the
 * one with bends (`orthogonalPath`). 5 is React Flow's own default, so an edge without bends is drawn
 * as before.
 */
export const EDGE_CORNER_RADIUS = 5;
/** Shift+arrow moves a bend handle this far: 4 grid steps. */
export const WAYPOINT_LARGE_STEP = 4 * SNAP_STEP;
/** Space between an edge's name and the box behind it (horizontal, vertical): 2 and 1 steps. */
export const EDGE_LABEL_PADDING: [number, number] = [2 * SPACING_STEP, SPACING_STEP];
/** Same value as `--radius-sm`. */
export const EDGE_LABEL_RADIUS = 4;
/** An edge's name wraps onto lines past this width of the sheet, so it never runs under a panel. */
export const EDGE_LABEL_MAX_WIDTH = 240;

/** The initial view never zooms in past 100%. */
export const FIT_VIEW_MAX_ZOOM = 1;
/** The range of the zoom: 25% to 200%. At 25% a sheet of 30 nodes spread over 3000×2000 fits one screen. */
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;
/**
 * Below this the background dots are not drawn: the gap of 24 would shrink under 12 px and the dots
 * (2 px across at 100%) would be a grey haze under the nodes. 12 px was the tightest gap at the old minimum.
 */
export const DOTS_MIN_ZOOM = 0.5;

export function snapToGrid(value: number): number {
  const snapped = Math.round(value / SNAP_STEP) * SNAP_STEP;

  // Math.round(-0.4) is -0, which is not equal to 0 under Object.is
  return snapped === 0 ? 0 : snapped;
}
