import { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import type { NodeCornerAt } from '@/common/types/canvas/node/keep-clear';
import type {
  DragEventLike,
  PlacedNode,
  DropDeps,
  CornerSearch,
  CornerSurroundings,
  RingWalk,
} from '@/common/types/canvas/node/palette-drop';
import type { Point } from '@/common/types/canvas/point';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createCommandRunner } from '@/editor';
import { nodePosition } from '@/model';
import { getNodeType, isNodeTypeKey } from '@/model/registry';
import { nodeCornerAt } from '@/canvas/geometry';
import { NODE_WIDTH, SHEET_LAST, SNAP_STEP } from '@/canvas/metrics';
import { clampPoint } from '@/canvas/sheet-limit';
import { nodeHeight } from './node-look';

/** The value of the drag data is a node type key. */
export const NODE_TYPE_MIME = 'application/x-ssd-node-type';

/** Other drags are not accepted. */
export function canAcceptNodeDrag(event: Pick<DragEventLike, 'dataTransfer'>): boolean {
  return event.dataTransfer?.types.includes(NODE_TYPE_MIME) ?? false;
}

/** `corner` is the top-left one, as the layout stores it; the node is named by its type. */
export function newNodeCommand(id: string, typeKey: string, corner: Point): EditorCommand {
  return {
    type: SCHEMA_COMMAND.addNode,
    args: { id, type: typeKey, name: getNodeType(typeKey).label, position: corner },
  };
}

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

/** `cornerAt` takes the middle of a node; `freeCorner` asks with its corner. */
export function clearCorner(typeKey: string, cornerAt: NodeCornerAt) {
  return (corner: Point) =>
    cornerAt({ x: corner.x + NODE_WIDTH / 2, y: corner.y + nodeHeight(typeKey) / 2 }, typeKey);
}

/**
 * The nearest corner to `wanted` that `clear` keeps in view and off the stamp, never on the very corner of
 * another node and never beyond the sheet's limit. See docs/code/canvas-lines.md.
 */
export function freeCorner(
  wanted: Point,
  typeKey: string,
  { nodes, clear = (corner) => corner }: CornerSurroundings,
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
    // The view is full: without `clear` the node goes just past its edge; there are fewer nodes than
    // places on the sheet, so rings without an end find one
    findFarAround(search, { step: WAY_STEP, toward, place: clampPoint })
  );
}

function placeOf(search: CornerSearch, corner: Point): Point {
  return clampPoint(search.clear(corner));
}

/** Also notes that the sheet's limit is reached. */
function stepOnward(search: CornerSearch, shift: number): Point {
  const { wanted } = search;
  const corner =
    shift === 0 ? search.first : placeOf(search, { x: wanted.x + shift, y: wanted.y + shift });

  search.isLimitReached ||= Math.abs(corner.x) === SHEET_LAST || Math.abs(corner.y) === SHEET_LAST;

  return corner;
}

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

// Per axis, the side where places reach further from the first one; even: towards the sheet's origin
function roomierSide(search: CornerSearch, axis: 'x' | 'y'): number {
  const { first } = search;
  const reach = (sign: number) => {
    const far = first[axis] + sign * WAY_STEP * MAX_STEPS;

    return Math.abs(placeOf(search, { ...first, [axis]: far })[axis] - first[axis]);
  };

  return Math.sign(reach(1) - reach(-1)) || (first[axis] > 0 ? -1 : 1);
}

// The borders of the squares around the first place, the nearest first and within one the side of `toward`
function findAround(search: CornerSearch, walk: RingWalk): Point | null {
  for (let ring = 1; ring <= MAX_STEPS; ring++) {
    const corner = findOnRing(search, ring, walk);

    if (corner !== null) {
      return corner;
    }
  }

  return null;
}

function findFarAround(search: CornerSearch, walk: RingWalk): Point {
  for (let ring = 1; ; ring++) {
    const corner = findOnRing(search, ring, walk);

    if (corner !== null) {
      return corner;
    }
  }
}

function findOnRing(search: CornerSearch, ring: number, walk: RingWalk): Point | null {
  const { first, occupied } = search;
  const { step, toward, place } = walk;

  for (let column = ring; column >= -ring; column--) {
    // A column inside the square has only its two ends on the border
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

/** The node is centred on the drop point, selected, and moved off a place where it would not be seen. */
export function handleDrop(event: DragEventLike, deps: DropDeps): void {
  event.preventDefault();
  const key = event.dataTransfer?.getData(NODE_TYPE_MIME) ?? '';

  if (!isNodeTypeKey(key)) {
    return;
  }

  const point = deps.toFlowPosition({ x: event.clientX, y: event.clientY });
  const cornerAt = deps.cornerAt ?? nodeCornerAt;
  const corner = freeCorner(nodeCornerAt(point, key), key, {
    nodes: placedNodes(deps.getSchema()),
    clear: clearCorner(key, cornerAt),
  });
  const id = deps.newId();
  const runCommand = createCommandRunner(deps.dispatch, deps.onRejected);
  const isAdded = runCommand(newNodeCommand(id, key, corner));

  if (isAdded) {
    deps.select({ nodes: [id], edges: [] });
  }
}
