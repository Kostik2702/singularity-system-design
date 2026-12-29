import type { NodeChange } from '@xyflow/react';
import { SCHEMA_COMMAND } from '../common/constants/editor/schema-command';
import type { CommandDeps } from '../common/types/canvas/command-deps';
import type { NodeChangeDeps, PositionReports } from '../common/types/canvas/node-moves';
import type { Point } from '../common/types/canvas/point';
import type { SchemaFile } from '../common/types/model/schema/schema';
import type { NodeMove } from '../common/types/model/operation-args';
import { createCommandRunner } from '../editor';
import { layoutPosition } from './geometry';
import { applySelectionChanges } from './selection-changes';
import { limitedMoves } from './sheet-limit';

/**
 * The reported places brought inside the sheet's limit, each counted from the place in the layout, which
 * is where the move began. A node reported where it began has not been moved, unless `hasMoved` says so.
 */
function limited(
  schema: SchemaFile,
  reported: ReadonlyMap<string, Point>,
  hasMoved: (id: string) => boolean,
): Map<string, Point> {
  const places = new Map(reported);
  const moved = [...reported]
    .map(([id, to]) => ({ id, to, from: layoutPosition(schema, id) }))
    .filter(({ id, from, to }) => isElsewhere(from, to) || hasMoved(id));
  const clamped = limitedMoves(moved);

  moved.forEach(({ id }, i) => {
    const place = clamped[i];

    if (place !== undefined) {
      places.set(id, place);
    }
  });

  return places;
}

/** Whether `place` is not the point `from`; a missing place is not it either. */
function isElsewhere(place: Point | undefined, from: Point): boolean {
  return place?.x !== from.x || place.y !== from.y;
}

/**
 * React Flow reports a drag as a stream of position changes with `dragging: true`, then one batch
 * with `dragging: false` that holds the final position of every dragged node. The stream stays in
 * the canvas; the final batch becomes exactly one `moveNodes` (none when nothing moved).
 *
 * An arrow key sends no stream: React Flow reports the new position at once as a batch with
 * `dragging: false` (`updateNodePositions(nodeUpdates)` in `useMoveSelectedNodes`). The end of a
 * mouse drag is the same kind of batch, so the two differ only in whether the stream came before:
 * a settled batch whose nodes were not being dragged is a key press, and its `moveNodes` is marked
 * `keyboard` so that a held key makes one history entry.
 */
export function handleNodeChanges(changes: readonly NodeChange[], deps: NodeChangeDeps): void {
  applyToSelection(changes, deps);

  // read before the stream of this batch is written: it tells what was dragged until now
  const wasDragged = deps.getDragged();
  const { streaming, reported } = positionsOf(changes);

  if (streaming.size > 0) {
    showDragged(streaming, deps);
  }

  if (reported.size > 0) {
    settleMoves(reported, wasDragged, deps);
  }
}

function applyToSelection(changes: readonly NodeChange[], deps: NodeChangeDeps): void {
  const selection = deps.getSelection();
  const nodes = applySelectionChanges(selection.nodes, changes);

  if (nodes !== selection.nodes) {
    deps.select({ nodes: [...nodes], edges: [...selection.edges] });
  }
}

/** The places of the batch: those of a drag under way apart from the settled ones. */
function positionsOf(changes: readonly NodeChange[]): PositionReports {
  const streaming = new Map<string, Point>();
  const reported = new Map<string, Point>();

  for (const change of changes) {
    if (change.type !== 'position' || change.position === undefined) {
      continue;
    }

    (change.dragging === true ? streaming : reported).set(change.id, change.position);
  }

  return { streaming, reported };
}

function showDragged(streaming: ReadonlyMap<string, Point>, deps: NodeChangeDeps): void {
  const shown = limited(deps.getSchema(), streaming, () => true);

  deps.setDragged((previous) => new Map([...previous, ...shown]));
}

/** The end of a move: the command for what moved, and the canvas lets go of the nodes. */
function settleMoves(
  reported: ReadonlyMap<string, Point>,
  wasDragged: ReadonlyMap<string, Point>,
  deps: NodeChangeDeps,
): void {
  const schema = deps.getSchema();
  const settled = limited(schema, reported, (id) => wasDragged.has(id));
  const moves = movesOf(schema, settled);

  if (moves.length > 0) {
    const isKeyPress = [...settled.keys()].every((id) => !wasDragged.has(id));

    sendMoves(moves, isKeyPress, deps);
  }

  deps.setDragged((previous) => {
    const next = new Map(previous);

    for (const id of settled.keys()) {
      next.delete(id);
    }

    return next;
  });
  const held = [...reported]
    .filter(([id, asked]) => isElsewhere(settled.get(id), asked))
    .map(([id]) => id);

  if (held.length > 0) {
    deps.resync?.(held);
  }
}

/** The nodes of the schema that ended away from where the layout has them. */
function movesOf(schema: SchemaFile, settled: ReadonlyMap<string, Point>): NodeMove[] {
  const known = new Set(schema.nodes.map((node) => node.id));

  return [...settled]
    .filter(([id]) => known.has(id))
    .filter(([id, place]) => isElsewhere(layoutPosition(schema, id), place))
    .map(([id, { x, y }]) => ({ id, x, y }));
}

function sendMoves(moves: NodeMove[], isKeyPress: boolean, deps: CommandDeps): void {
  createCommandRunner(deps.dispatch, deps.onRejected)(
    { type: SCHEMA_COMMAND.moveNodes, moves },
    isKeyPress ? { keyboard: true } : undefined,
  );
}
