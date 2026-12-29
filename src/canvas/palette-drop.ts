import { SCHEMA_COMMAND } from '../common/constants/editor/schema-command';
import { createCommandRunner } from '../editor';
import type { EditorCommand } from '../common/types/editor/editor-command';
import type { EditorSelection } from '../common/types/editor/editor-selection';
import { nodePosition, type SchemaFile } from '../model';
import { getNodeType, isNodeTypeKey } from '../model/registry';
import type { CommandDeps } from './command-deps';
import { nodeCornerAt, type Point } from './geometry';
import type { CornerAt } from './keep-clear';
import { NODE_WIDTH, SHEET_LAST, SNAP_STEP } from './metrics';
import { nodeHeight } from './node-look';
import { clampPoint } from './sheet-limit';

/** Drag-and-drop data type of the palette; the value is a node type key. */
export const NODE_TYPE_MIME = 'application/x-ssd-node-type';

/** The part of a drag event the drop logic reads; React's DragEvent fits it. */
export interface DragEventLike {
  dataTransfer: Pick<DataTransfer, 'getData' | 'types'> | null;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
}

/** True while a palette drag is over the canvas; other drags are not accepted. */
export function acceptsNodeDrag(event: Pick<DragEventLike, 'dataTransfer'>): boolean {
  return event.dataTransfer?.types.includes(NODE_TYPE_MIME) ?? false;
}

/** The command that adds a node of this type at `corner` (the top-left corner, as the layout stores it), named by its type. */
export function newNodeCommand(id: string, typeKey: string, corner: Point): EditorCommand {
  return {
    type: SCHEMA_COMMAND.addNode,
    args: { id, type: typeKey, name: getNodeType(typeKey).label, position: corner },
  };
}

/** A node that stands on the sheet: its type (the height depends on it) and its top-left corner. */
export interface PlacedNode {
  typeKey: string;
  position: Point;
}

/** The nodes of the schema that have a place on the sheet. */
export function placedNodes(schema: SchemaFile): PlacedNode[] {
  return schema.nodes.flatMap((node) => {
    const position = nodePosition(schema, node.id);

    return position === undefined ? [] : [{ typeKey: node.type, position }];
  });
}

const MAX_STEPS = 32;

const overlaps = (corner: Point, typeKey: string, other: PlacedNode) =>
  corner.x < other.position.x + NODE_WIDTH &&
  corner.x + NODE_WIDTH > other.position.x &&
  corner.y < other.position.y + nodeHeight(other.typeKey) &&
  corner.y + nodeHeight(typeKey) > other.position.y;

/** `cornerAt`, which is asked about the middle of a node, as the `clear` of `freeCorner`, which gives its corner. */
export const clearCorner = (typeKey: string, cornerAt: CornerAt) => (corner: Point) =>
  cornerAt({ x: corner.x + NODE_WIDTH / 2, y: corner.y + nodeHeight(typeKey) / 2 }, typeKey);

/**
 * The corner for a new node of this type asked to go to `wanted`. `clear` gives the nearest place to a
 * corner that is in view and off the stamp (default: the corner itself). While there is such a place
 * free, the node is in view, off the stamp and not on the very corner of one of `nodes`; on that very
 * corner it never is. No place is beyond the sheet's limit.
 *
 * Searched in this order, in steps of `2 * SNAP_STEP`:
 * 1. down and to the right from `wanted`, for a place that covers no node;
 * 2. if that way reached the limit, from the first place to the side with more room, likewise;
 * 3. both ways again, for a place where no node stands exactly;
 * 4. the rings around the first place, then the same rings in steps of `SNAP_STEP`;
 * 5. the view is full: the rings without `clear`, so the node goes just past the edge of the view.
 */
export function freeCorner(
  wanted: Point,
  typeKey: string,
  nodes: readonly PlacedNode[],
  clear: (corner: Point) => Point = (corner) => corner,
): Point {
  const occupied = new Set(nodes.map(({ position }) => `${position.x},${position.y}`));
  const taken = (c: Point) => occupied.has(`${c.x},${c.y}`);
  const covers = (corner: Point) => nodes.some((n) => overlaps(corner, typeKey, n));
  const place = (corner: Point) => clampPoint(clear(corner));
  const first = place(wanted);

  let atLimit = false;
  const onward = (shift: number) => {
    const corner = shift === 0 ? first : place({ x: wanted.x + shift, y: wanted.y + shift });

    atLimit ||= Math.abs(corner.x) === SHEET_LAST || Math.abs(corner.y) === SHEET_LAST;

    return corner;
  };

  const find = (refused: (c: Point) => boolean, way: (shift: number) => Point) => {
    for (let step = 0; step <= MAX_STEPS; step++) {
      const corner = way(2 * SNAP_STEP * step);

      if (!refused(corner)) {
        return corner;
      }
    }

    return null;
  };

  const free = find(covers, onward);

  if (free !== null) {
    return free;
  }

  // per axis, the side where places reach further from the first one; even: towards the sheet's origin
  const side = (axis: 'x' | 'y') => {
    const reach = (sign: number) => {
      const far = first[axis] + sign * 2 * SNAP_STEP * MAX_STEPS;

      return Math.abs(place({ ...first, [axis]: far })[axis] - first[axis]);
    };

    return Math.sign(reach(1) - reach(-1)) || (first[axis] > 0 ? -1 : 1);
  };

  const toX = side('x');
  const toY = side('y');
  const inward = (shift: number) => place({ x: first.x + toX * shift, y: first.y + toY * shift });
  // the borders of the squares around the first place, the nearest first and within one the side of (toX, toY)
  const around = (step: number, rings: number, to: (c: Point) => Point) => {
    for (let ring = 1; ring <= rings; ring++) {
      for (let i = ring; i >= -ring; i--) {
        // a column inside the square has only its two ends on the border
        const gap = Math.abs(i) === ring ? 1 : 2 * ring;

        for (let j = ring; j >= -ring; j -= gap) {
          const corner = to({ x: first.x + toX * i * step, y: first.y + toY * j * step });

          if (!taken(corner)) {
            return corner;
          }
        }
      }
    }

    return null;
  };

  return (
    (atLimit ? find(covers, inward) : null) ??
    find(taken, onward) ??
    find(taken, inward) ??
    around(2 * SNAP_STEP, MAX_STEPS, place) ??
    around(SNAP_STEP, MAX_STEPS, place) ??
    // there are fewer nodes than places on the sheet, so rings without an end find one
    around(2 * SNAP_STEP, Infinity, clampPoint)!
  );
}

export interface DropDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  /** Selects the node that was added. */
  select: (selection: EditorSelection) => void;
  /** Screen (client) coordinates -> canvas coordinates, accounting for pan and zoom. */
  toFlowPosition: (screen: Point) => Point;
  newId: () => string;
  /** The corner of a node of this type centred on a point of the canvas (`placeClear`); defaults to `nodeCornerAt`. */
  cornerAt?: CornerAt;
}

/**
 * A palette drop creates one node centred on the drop point (canvas coordinates) and selects it; its
 * corner is snapped to the grid, `cornerAt` may move it off a place where the node would not be seen,
 * and it is moved on diagonally while it would cover another node.
 */
export function handleDrop(event: DragEventLike, deps: DropDeps): void {
  event.preventDefault();
  const key = event.dataTransfer?.getData(NODE_TYPE_MIME) ?? '';

  if (!isNodeTypeKey(key)) {
    return;
  }

  const point = deps.toFlowPosition({ x: event.clientX, y: event.clientY });
  const cornerAt = deps.cornerAt ?? nodeCornerAt;
  const corner = freeCorner(
    nodeCornerAt(point, key),
    key,
    placedNodes(deps.getSchema()),
    clearCorner(key, cornerAt),
  );
  const id = deps.newId();
  const added = createCommandRunner(
    deps.dispatch,
    deps.onRejected,
  )(newNodeCommand(id, key, corner));

  if (added) {
    deps.select({ nodes: [id], edges: [] });
  }
}
