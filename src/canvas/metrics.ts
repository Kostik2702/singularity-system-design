/**
 * Numbers React Flow needs as numbers: multiples of the design system's step (`--spacing`), except line
 * weights, the dot radius and the corner radius of an edge. metrics.test.ts ties them to tokens.css.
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
export const NOTE_HEIGHT = NOTE_HEIGHT_STEPS * SPACING_STEP;
export const SNAP_STEP = SNAP_SPACING_STEPS * SPACING_STEP;
/** How far from the origin of the sheet a node's corner and a bend can be taken, on each axis. */
export const SHEET_LIMIT = 8000;
/** The last place of the grid inside that limit. */
export const SHEET_LAST = Math.floor(SHEET_LIMIT / SNAP_STEP) * SNAP_STEP;
/** Side of a connection point (`size-3` on the handle in schema-node.tsx). */
export const HANDLE_SIZE = HANDLE_SIZE_STEPS * SPACING_STEP;
export const DOT_GAP = DOT_GAP_STEPS * SPACING_STEP;
/** In px at 100%. */
export const DOT_RADIUS = 1;

export const EDGE_DASH = `${2 * SPACING_STEP} ${SPACING_STEP}`;
export const EDGE_STROKE = 2;
export const EDGE_STROKE_SELECTED = 3;
export const SELF_LOOP_REACH = SELF_LOOP_REACH_STEPS * SPACING_STEP;
export const SELF_LOOP_RADIUS = 2 * SPACING_STEP;
/** 5 is React Flow's own default, so an edge without bends looks the same as one with them. */
export const EDGE_CORNER_RADIUS = 5;
export const WAYPOINT_LARGE_STEP = WAYPOINT_LARGE_SNAP_STEPS * SNAP_STEP;
/** Horizontal, vertical. */
export const EDGE_LABEL_PADDING: [number, number] = [2 * SPACING_STEP, SPACING_STEP];
/** Same value as `--radius-sm`. */
export const EDGE_LABEL_RADIUS = 4;
/** The name wraps past this width of the sheet, so it never runs under a panel. */
export const EDGE_LABEL_MAX_WIDTH = 240;

/** The initial view never zooms in past 100%. */
export const FIT_VIEW_MAX_ZOOM = 1;
/** At the minimum zoom a sheet of 30 nodes spread over 3000×2000 fits one screen. */
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;
/** Below this the gap of the dots (24) shrinks under 12 px, and they turn into a grey haze under the nodes. */
export const DOTS_MIN_ZOOM = 0.5;

export function snapToGrid(value: number): number {
  const snapped = Math.round(value / SNAP_STEP) * SNAP_STEP;

  // Math.round(-0.4) is -0, which is not equal to 0 under Object.is
  return snapped === 0 ? 0 : snapped;
}
