import { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import type { NodeCornerAt } from '@/common/types/canvas/keep-clear';
import type {
  DragEventLike,
  PlacedNode,
  DropDeps,
  CornerSearch,
  RingWalk,
} from '@/common/types/canvas/palette-drop';
import type { Point } from '@/common/types/canvas/point';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createCommandRunner } from '@/editor';
import { nodePosition } from '@/model';
import { getNodeType, isNodeTypeKey } from '@/model/registry';
import { nodeCornerAt } from './geometry';
import { NODE_WIDTH, SHEET_LAST, SNAP_STEP } from './metrics';
import { nodeHeight } from './node-look';
import { clampPoint } from './sheet-limit';

/** Drag-and-drop data type of the palette; the value is a node type key. */
export const NODE_TYPE_MIME = 'application/x-ssd-node-type';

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

/** The nodes of the schema that have a place on the sheet. */
export function placedNodes(schema: SchemaFile): PlacedNode[] {
  return schema.nodes.flatMap((node) => {
    const position = nodePosition(schema, node.id);

    return position === undefined ? [] : [{ typeKey: node.type, position }];
  });
}

const MAX_STEPS = 32;
const WAY_STEP = 2 * SNAP_STEP;

function isOverlapping(corner: Point, typeKey: string, other: PlacedNode): boolean {
  const isSameColumn =
    corner.x < other.position.x + NODE_WIDTH && corner.x + NODE_WIDTH > other.position.x;

  return (
    isSameColumn &&
    corner.y < other.position.y + nodeHeight(other.typeKey) &&
    corner.y + nodeHeight(typeKey) > other.position.y
  );
}

function cornerKey({ x, y }: Point): string {
  return `${x},${y}`;
}

/** `cornerAt`, which is asked about the middle of a node, as the `clear` of `freeCorner`, which gives its corner. */
export function clearCorner(typeKey: string, cornerAt: NodeCornerAt) {
  return (corner: Point) =>
    cornerAt({ x: corner.x + NODE_WIDTH / 2, y: corner.y + nodeHeight(typeKey) / 2 }, typeKey);
}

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
  const occupied = new Set(nodes.map(({ position }) => cornerKey(position)));
  const first = clampPoint(clear(wanted));
  const search: CornerSearch = {
    wanted,
    occupied,
    clear,
    first,
    isLimitReached: false,
  };
  const isTaken = (corner: Point) => occupied.has(cornerKey(corner));
  const isCovered = (corner: Point) => nodes.some((node) => isOverlapping(corner, typeKey, node));
  const place = (corner: Point) => placeOf(search, corner);
  const onward = (shift: number) => stepOnward(search, shift);

  const free = findOnWay(isCovered, onward);

  if (free !== null) {
    return free;
  }

  const toward = { x: roomierSide(search, 'x'), y: roomierSide(search, 'y') };
  const inward = (shift: number) =>
    place({ x: first.x + toward.x * shift, y: first.y + toward.y * shift });
  const wide: RingWalk = { step: WAY_STEP, toward, place };

  return (
    (search.isLimitReached ? findOnWay(isCovered, inward) : null) ??
    findOnWay(isTaken, onward) ??
    findOnWay(isTaken, inward) ??
    findAround(search, wide) ??
    findAround(search, { step: SNAP_STEP, toward, place }) ??
    // there are fewer nodes than places on the sheet, so rings without an end find one
    findFarAround(search, { step: WAY_STEP, toward, place: clampPoint })
  );
}

function placeOf(search: CornerSearch, corner: Point): Point {
  return clampPoint(search.clear(corner));
}

/** The place `shift` down and to the right of the wanted one; notes that the sheet's limit is reached. */
function stepOnward(search: CornerSearch, shift: number): Point {
  const { wanted } = search;
  const corner =
    shift === 0 ? search.first : placeOf(search, { x: wanted.x + shift, y: wanted.y + shift });

  search.isLimitReached ||= Math.abs(corner.x) === SHEET_LAST || Math.abs(corner.y) === SHEET_LAST;

  return corner;
}

/** The first corner of the way, `MAX_STEPS` steps long, that is not refused. */
function findOnWay(
  isRefused: (corner: Point) => boolean,
  cornerAfter: (shift: number) => Point,
): Point | null {
  for (let step = 0; step <= MAX_STEPS; step++) {
    const corner = cornerAfter(WAY_STEP * step);

    if (!isRefused(corner)) {
      return corner;
    }
  }

  return null;
}

// per axis, the side where places reach further from the first one; even: towards the sheet's origin
function roomierSide(search: CornerSearch, axis: 'x' | 'y'): number {
  const { first } = search;
  const reach = (sign: number) => {
    const far = first[axis] + sign * WAY_STEP * MAX_STEPS;

    return Math.abs(placeOf(search, { ...first, [axis]: far })[axis] - first[axis]);
  };

  return Math.sign(reach(1) - reach(-1)) || (first[axis] > 0 ? -1 : 1);
}

// the borders of the squares around the first place, the nearest first and within one the side of `toward`
function findAround(search: CornerSearch, walk: RingWalk): Point | null {
  for (let ring = 1; ring <= MAX_STEPS; ring++) {
    const corner = findOnRing(search, ring, walk);

    if (corner !== null) {
      return corner;
    }
  }

  return null;
}

/** As `findAround`, over as many rings as it takes to find a free corner. */
function findFarAround(search: CornerSearch, walk: RingWalk): Point {
  for (let ring = 1; ; ring++) {
    const corner = findOnRing(search, ring, walk);

    if (corner !== null) {
      return corner;
    }
  }
}

/** The first corner on the border of one square that no node stands on exactly. */
function findOnRing(search: CornerSearch, ring: number, walk: RingWalk): Point | null {
  const { first, occupied } = search;
  const { step, toward, place } = walk;

  for (let column = ring; column >= -ring; column--) {
    // a column inside the square has only its two ends on the border
    const gap = Math.abs(column) === ring ? 1 : 2 * ring;

    for (let row = ring; row >= -ring; row -= gap) {
      const corner = place({
        x: first.x + toward.x * column * step,
        y: first.y + toward.y * row * step,
      });

      if (!occupied.has(cornerKey(corner))) {
        return corner;
      }
    }
  }

  return null;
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
