/**
 * The only place with numbers React Flow needs as numbers. Every one is a multiple of the design
 * system's step (`--spacing`), except the line weights, the radius of a background dot and the corner
 * radius of an edge (React Flow's own default); metrics.test.ts ties them to tokens.css.
 */
export const SPACING_STEP = 4;

const NODE_WIDTH_STEPS = 46;
const NODE_HEIGHT_STEPS = 16;
const NOTE_HEIGHT_STEPS = 22;
const SNAP_SPACING_STEPS = 3;
const HANDLE_SIZE_STEPS = 3;
const DOT_GAP_STEPS = 6;
const SELF_LOOP_REACH_STEPS = 10;
const WAYPOINT_LARGE_SNAP_STEPS = 4;

export const NODE_WIDTH = NODE_WIDTH_STEPS * SPACING_STEP;
/** The same value as `--spacing-node`. */
export const NODE_HEIGHT = NODE_HEIGHT_STEPS * SPACING_STEP;
/** A note is taller than a node. */
export const NOTE_HEIGHT = NOTE_HEIGHT_STEPS * SPACING_STEP;
/** Node positions snap to this grid. */
export const SNAP_STEP = SNAP_SPACING_STEPS * SPACING_STEP;
/** How far from the origin of the sheet a node's corner and a bend can be taken, on each axis. */
export const SHEET_LIMIT = 8000;
/** The last place of the grid inside that limit. */
export const SHEET_LAST = Math.floor(SHEET_LIMIT / SNAP_STEP) * SNAP_STEP;
/** Side of a connection point (`size-3` on the handle in schema-node.tsx). */
export const HANDLE_SIZE = HANDLE_SIZE_STEPS * SPACING_STEP;
/** Distance between the background dots. */
export const DOT_GAP = DOT_GAP_STEPS * SPACING_STEP;
/** Radius of a background dot, in px at 100%. */
export const DOT_RADIUS = 1;

/** Dash and gap of a dashed edge: 2 and 1 steps. */
export const EDGE_DASH = `${2 * SPACING_STEP} ${SPACING_STEP}`;
/** Line weights, not layout: a plain edge, and one that is selected or being drawn. */
export const EDGE_STROKE = 2;
export const EDGE_STROKE_SELECTED = 3;
/** How far the loop of an edge from a node to itself reaches out of the node. */
export const SELF_LOOP_REACH = SELF_LOOP_REACH_STEPS * SPACING_STEP;
/** Rounding of the corners of that loop: 2 steps. */
export const SELF_LOOP_RADIUS = 2 * SPACING_STEP;
/**
 * Rounding of the corners of an edge: the automatic one (`getSmoothStepPath`'s `borderRadius`) and the
 * one with bends (`orthogonalPath`). 5 is React Flow's own default, so an edge without bends is drawn
 * as before.
 */
export const EDGE_CORNER_RADIUS = 5;
/** Shift+arrow moves a bend handle this far. */
export const WAYPOINT_LARGE_STEP = WAYPOINT_LARGE_SNAP_STEPS * SNAP_STEP;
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
